import { TRADE_EXPIRY_MS, TRADE_HISTORY_LIMIT, TRADE_MAX_ITEMS, TRADE_MAX_PENDING } from "../config/social.ts";
import type { ActionHandler } from "../core/context.ts";
import { fail } from "../core/errors.ts";
import { countItems, normalizeItemRequest } from "../domain/items.ts";
import { slabView } from "../domain/slabs.ts";
import { pushNotification } from "../repositories/notifications.ts";
import { lockPlayers } from "../repositories/players.ts";
import { findProfileByUsername } from "../repositories/profiles.ts";
import { findByIds } from "../repositories/slabs.ts";
import { incrementStats } from "../repositories/stats.ts";
import {
  addTradeItems, countPending, createTrade, findTrade, getTradeItems, getTradeItemsViews, lockTradeStatus,
  setTradeStatus, tradesOfPlayer,
} from "../repositories/trades.ts";
import { deposit, ensureHeld, resolveHoldings, withdraw } from "../services/inventory.ts";
import { trackQuest } from "../services/quests.ts";
import { text } from "../utils/validation.ts";

const isExpired = (createdAt: Date) => Date.now() - createdAt.getTime() > TRADE_EXPIRY_MS;

/** The offered items are held in escrow by the trade until it is answered. */
export const tradePropose: ActionHandler = async ({ db, player, cards, body }) => {
  const target = await findProfileByUsername(db, text(body.to).trim());
  if (!target) fail("not_found", "Joueur introuvable.");
  if (target.id === player.id) fail("bad_request", "Tu ne peux pas t'échanger des cartes avec toi-même.");
  if ((await countPending(db, player.id, "proposer")) >= TRADE_MAX_PENDING) {
    fail("too_many", `Tu as déjà ${TRADE_MAX_PENDING} propositions en attente.`);
  }
  const offerRequest = normalizeItemRequest(body.offer);
  const wantRequest = normalizeItemRequest(body.want);
  if (!countItems(offerRequest) && !countItems(wantRequest)) fail("bad_request", "Choisis au moins une carte.");
  if (countItems(offerRequest) > TRADE_MAX_ITEMS || countItems(wantRequest) > TRADE_MAX_ITEMS) {
    fail("bad_request", "Trop de cartes dans cet échange.");
  }

  const offer = await resolveHoldings(db, player.id, offerRequest, cards, "me");
  const want = await resolveHoldings(db, target.id, wantRequest, cards, "them");
  await withdraw(db, player.id, offer);
  const tradeId = await createTrade(db, player.id, target.id);
  await addTradeItems(db, tradeId, "offer", offer);
  await addTradeItems(db, tradeId, "want", want);
  return { sent: true };
};

export const tradesList: ActionHandler = async ({ db, player, reveal }) => {
  const trades = await tradesOfPlayer(db, player.id);

  // Lazy expiration of my own proposals: the escrow comes back to me
  for (const t of trades) {
    if (t.proposerId === player.id && t.status === "pending" && isExpired(t.createdAt) && await setTradeStatus(db, t.id, "pending", "expired")) {
      await deposit(db, player.id, await getTradeItems(db, t.id, "offer"));
      t.status = "expired";
    }
  }

  const newestFirst = (a: typeof trades[number], b: typeof trades[number]) => b.createdAt.getTime() - a.createdAt.getTime();
  const incoming = trades.filter((t) => t.recipientId === player.id && t.status === "pending" && !isExpired(t.createdAt)).sort(newestFirst);
  const outgoing = trades.filter((t) => t.proposerId === player.id && t.status === "pending").sort(newestFirst);
  const history = trades.filter((t) => t.status !== "pending").sort(newestFirst).slice(0, TRADE_HISTORY_LIMIT);

  // Only what is displayed gets its items loaded: the history of a long-time trader is far larger than what is shown
  const items = await getTradeItemsViews(db, [...incoming, ...outgoing, ...history].map((t) => t.id));
  const view = (t: typeof trades[number]) => {
    const { offer, want } = items.get(t.id)!;
    for (const side of [offer, want]) reveal([...Object.keys(side.cards), ...side.slabs.map((s) => s.cardId)]);
    return {
      id: t.id, from: t.proposerName, to: t.recipientName, status: t.status, created_at: t.createdAt,
      offer: { cards: offer.cards, slabs: offer.slabs.map(slabView) },
      want: { cards: want.cards, slabs: want.slabs.map(slabView) },
    };
  };
  return { incoming: incoming.map(view), outgoing: outgoing.map(view), history: history.map(view) };
};

export const tradeCancel: ActionHandler = async ({ db, player, body }) => {
  const trade = await findTrade(db, text(body.id));
  if (!trade || trade.proposerId !== player.id || trade.status !== "pending") fail("not_found", "Proposition introuvable.");
  if (!(await setTradeStatus(db, trade.id, "pending", "cancelled"))) fail("not_found", "Proposition introuvable.");
  await deposit(db, player.id, await getTradeItems(db, trade.id, "offer"));
  return { ok: true };
};

export const tradeDecline: ActionHandler = async ({ db, player, body }) => {
  const trade = await findTrade(db, text(body.id));
  if (!trade || trade.recipientId !== player.id || trade.status !== "pending") fail("not_found", "Proposition introuvable.");
  await lockPlayers(db, [player.id, trade.proposerId]);
  if (!(await setTradeStatus(db, trade.id, "pending", "declined"))) fail("not_found", "Proposition introuvable.");

  await deposit(db, trade.proposerId, await getTradeItems(db, trade.id, "offer"));
  await pushNotification(db, { playerId: trade.proposerId, kind: "trade_declined", counterpartId: player.id });
  return { ok: true };
};

/** Swaps the items: the proposer's escrow goes to the recipient, what was asked goes the other way. */
export const tradeAccept: ActionHandler = async ({ db, player, cards, body }) => {
  const trade = await findTrade(db, text(body.id));
  if (!trade || trade.recipientId !== player.id || trade.status !== "pending") fail("not_found", "Proposition introuvable ou déjà traitée.");
  if (isExpired(trade.createdAt)) fail("expired", "Cette proposition a expiré.");
  await lockPlayers(db, [player.id, trade.proposerId]);
  if ((await lockTradeStatus(db, trade.id)) !== "pending") fail("not_found", "Proposition introuvable ou déjà traitée.");

  const [offer, want] = await Promise.all([getTradeItems(db, trade.id, "offer"), getTradeItems(db, trade.id, "want")]);
  await ensureHeld(db, player.id, want, cards);
  await withdraw(db, player.id, want);   // must come first: the wanted slabs go through escrow on their way to the proposer

  const [, , offeredSlabs] = await Promise.all([
    deposit(db, trade.proposerId, want),
    deposit(db, player.id, offer),
    findByIds(db, offer.slabIds),
    setTradeStatus(db, trade.id, "pending", "accepted"),
    ...[player.id, trade.proposerId].flatMap((playerId) => [
      incrementStats(db, playerId, { tradesCompleted: 1 }),
      trackQuest(db, playerId, "deals"),
    ]),
    pushNotification(db, { playerId: trade.proposerId, kind: "trade_accepted", counterpartId: player.id }),
  ]);
  return { received: { cards: offer.cards, slabs: offeredSlabs.map(slabView) } };
};
