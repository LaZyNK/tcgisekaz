import {
  MARKET_BROWSE_LIMIT, MARKET_HANDMADE_PRICE, MARKET_MAX_COPIES_PER_LISTING, MARKET_MAX_LISTINGS, MARKET_TAX,
  SLAB_MAX_PRICE, SLAB_MIN_PRICE,
} from "../config/social.ts";
import { RARITY_RULES } from "../config/rarity.ts";
import type { ActionHandler } from "../core/context.ts";
import { fail } from "../core/errors.ts";
import { getQuantities } from "../repositories/collection.ts";
import {
  activeOfSeller, browseOthers, countActive, createListings, filterListings, findListing, lockListingStatus,
  setListingStatus, type BrowseFilter,
} from "../repositories/listings.ts";
import { pushNotification } from "../repositories/notifications.ts";
import { creditPlayer, lockPlayers } from "../repositories/players.ts";
import { findOwnedByUids } from "../repositories/slabs.ts";
import { incrementStats } from "../repositories/stats.ts";
import { deposit, withdraw } from "../services/inventory.ts";
import { listingHoldings, listingView, saleProceeds } from "../services/market.ts";
import { trackQuest } from "../services/quests.ts";
import { clampInt, text, toInt } from "../utils/validation.ts";

export const marketBrowse: ActionHandler = async ({ db, player, body, reveal }) => {
  const filter: BrowseFilter = {
    kind: body.kind === "card" || body.kind === "slab" ? body.kind : undefined,
    cardId: body.cardId ? text(body.cardId) : undefined,
  };
  const [others, mine] = await Promise.all([browseOthers(db, player.id, filter, MARKET_BROWSE_LIMIT), activeOfSeller(db, player.id)]);
  reveal([...others, ...mine].map((l) => l.cardId));
  return {
    listings: others.map(listingView),
    mine: mine.map(listingView),
    taxPct: MARKET_TAX * 100,
    mineCount: filterListings(mine, filter).length,
  };
};

/** Normal cards sell at a fixed price (one listing per copy); slabs at the price the seller picks. */
export const marketList: ActionHandler = async ({ db, player, cards, body }) => {
  const active = await countActive(db, player.id);
  const kind = text(body.kind);

  if (kind === "card") {
    const cardId = text(body.cardId);
    const card = cards.byId.get(cardId);
    const copies = clampInt(body.qty, 1, MARKET_MAX_COPIES_PER_LISTING, 1);
    if (!card || ((await getQuantities(db, player.id, [cardId]))[cardId] ?? 0) < copies) fail("bad_card", "Tu n'as pas assez d'exemplaires.");
    if (active + copies > MARKET_MAX_LISTINGS) fail("too_many", `Maximum ${MARKET_MAX_LISTINGS} annonces en même temps.`);
    const price = card.handmade ? MARKET_HANDMADE_PRICE : RARITY_RULES[card.rarity].marketPrice;
    await withdraw(db, player.id, { cards: { [cardId]: copies }, slabIds: [] });
    await createListings(db, player.id, cardId, null, price, copies);
    return { listed: copies, price };
  }

  if (kind === "slab") {
    const [slab] = await findOwnedByUids(db, player.id, [text(body.uid)]);
    const price = toInt(body.price, NaN);
    if (!slab) fail("bad_card", "Carte gradée introuvable.");
    if (!(price >= SLAB_MIN_PRICE && price <= SLAB_MAX_PRICE)) fail("bad_price", `Le prix doit être entre ${SLAB_MIN_PRICE} et ${SLAB_MAX_PRICE} pièces.`);
    if (active + 1 > MARKET_MAX_LISTINGS) fail("too_many", `Maximum ${MARKET_MAX_LISTINGS} annonces en même temps.`);
    await withdraw(db, player.id, { cards: {}, slabIds: [slab.id] });
    await createListings(db, player.id, slab.cardId, slab.id, price);
    return { listed: 1, price };
  }

  return fail("bad_request", "Type d'annonce inconnu.");
};

export const marketCancel: ActionHandler = async ({ db, player, body }) => {
  const listing = await findListing(db, text(body.id));
  if (!listing || listing.sellerId !== player.id || listing.status !== "active") fail("not_found", "Annonce introuvable.");
  if (!(await setListingStatus(db, listing.id, "active", "cancelled"))) fail("not_found", "Annonce introuvable.");
  await deposit(db, player.id, listingHoldings(listing));
  return { ok: true };
};

/** The seller is credited right away (minus the market tax) and told at their next request. */
export const marketBuy: ActionHandler = async ({ db, player, body }) => {
  const listing = await findListing(db, text(body.id));
  if (!listing || listing.status !== "active") fail("not_found", "Cette annonce n'est plus disponible.");
  if (listing.sellerId === player.id) fail("bad_request", "C'est ta propre annonce.");
  if (player.coins < listing.price) fail("no_coins", `Il te faut 🪙 ${listing.price}.`);
  await lockPlayers(db, [player.id, listing.sellerId]);
  if ((await lockListingStatus(db, listing.id)) !== "active") fail("not_found", "Cette annonce n'est plus disponible.");

  const proceeds = saleProceeds(listing.price);
  await setListingStatus(db, listing.id, "active", "sold", player.id);
  player.coins -= listing.price;
  await creditPlayer(db, listing.sellerId, { coins: proceeds });
  await deposit(db, player.id, listingHoldings(listing));

  await incrementStats(db, player.id, { purchases: 1 });
  await incrementStats(db, listing.sellerId, { sales: 1 });
  await trackQuest(db, player.id, "deals");
  await trackQuest(db, listing.sellerId, "deals");
  await pushNotification(db, { playerId: listing.sellerId, kind: "listing_sold", counterpartId: player.id, cardId: listing.cardId, amount: proceeds });
  return { price: listing.price, kind: listing.slab ? "slab" : "card", cardId: listing.cardId };
};
