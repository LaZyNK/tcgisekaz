import type { Db } from "../core/db.ts";
import { isUuid } from "../utils/validation.ts";
import type { TradeSide, TradeStatus } from "../domain/enums.ts";
import type { CardCounts, Holdings, Slab } from "../domain/types.ts";
import { toSlab } from "./slabs.ts";

export interface Trade {
  id: string;
  proposerId: string;
  recipientId: string;
  proposerName: string;
  recipientName: string;
  status: TradeStatus;
  createdAt: Date;
}

const trades = (db: Db) => db`
  select t.id, t.proposer_id, t.recipient_id, a.username as proposer_name, b.username as recipient_name, t.status, t.created_at
  from trades t join players a on a.id = t.proposer_id join players b on b.id = t.recipient_id`;

export async function findTrade(db: Db, id: string): Promise<Trade | null> {
  if (!isUuid(id)) return null;
  const [row] = await db<Trade[]>`${trades(db)} where t.id = ${id}`;
  return row ?? null;
}


/** Re-reads the trade's status under a lock, so two concurrent answers cannot both win. */
export async function lockTradeStatus(db: Db, id: string): Promise<TradeStatus | null> {
  const [row] = await db<{ status: TradeStatus }[]>`select status from trades where id = ${id} for update`;
  return row?.status ?? null;
}

export async function tradesOfPlayer(db: Db, playerId: string): Promise<Trade[]> {
  return await db<Trade[]>`${trades(db)} where t.proposer_id = ${playerId} or t.recipient_id = ${playerId}`;
}

export async function createTrade(db: Db, proposerId: string, recipientId: string): Promise<string> {
  const [row] = await db<{ id: string }[]>`
    insert into trades (proposer_id, recipient_id) values (${proposerId}, ${recipientId}) returning id`;
  return row.id;
}

export async function setTradeStatus(db: Db, id: string, from: TradeStatus, to: TradeStatus): Promise<boolean> {
  const rows = await db`update trades set status = ${to}, resolved_at = now() where id = ${id} and status = ${from} returning 1`;
  return rows.length > 0;
}

export async function countPending(db: Db, playerId: string, as: "proposer" | "recipient"): Promise<number> {
  const [{ n }] = as === "proposer"
    ? await db<{ n: number }[]>`select count(*)::int as n from trades where proposer_id = ${playerId} and status = 'pending'`
    : await db<{ n: number }[]>`select count(*)::int as n from trades where recipient_id = ${playerId} and status = 'pending'`;
  return n;
}

export async function addTradeItems(db: Db, tradeId: string, side: TradeSide, items: Holdings): Promise<void> {
  const ids = Object.keys(items.cards);
  if (ids.length) {
    await db`
      insert into trade_cards (trade_id, side, card_id, quantity)
      select ${tradeId}, ${side}, t.card_id, t.qty from unnest(${ids}::text[], ${ids.map((id) => items.cards[id])}::int[]) as t(card_id, qty)`;
  }
  if (items.slabIds.length) {
    await db`
      insert into trade_slabs (trade_id, side, slab_id)
      select ${tradeId}, ${side}, s from unnest(${items.slabIds}::uuid[]) as s`;
  }
}

export async function getTradeItems(db: Db, tradeId: string, side: TradeSide): Promise<Holdings> {
  const [cards, slabs] = await Promise.all([
    db<{ cardId: string; quantity: number }[]>`select card_id, quantity from trade_cards where trade_id = ${tradeId} and side = ${side}`,
    db<{ slabId: string }[]>`select slab_id from trade_slabs where trade_id = ${tradeId} and side = ${side}`,
  ]);
  return { cards: Object.fromEntries(cards.map((c) => [c.cardId, c.quantity])), slabIds: slabs.map((s) => s.slabId) };
}

export interface TradeItemsView {
  cards: CardCounts;
  slabs: Slab[];
}

/** Both sides of several trades, with the full slabs, for display. */
export async function getTradeItemsViews(db: Db, tradeIds: string[]): Promise<Map<string, Record<TradeSide, TradeItemsView>>> {
  const views = new Map<string, Record<TradeSide, TradeItemsView>>();
  for (const id of tradeIds) views.set(id, { offer: { cards: {}, slabs: [] }, want: { cards: {}, slabs: [] } });
  if (!tradeIds.length) return views;
  const [cards, slabs] = await Promise.all([
    db<{ tradeId: string; side: TradeSide; cardId: string; quantity: number }[]>`
      select trade_id, side, card_id, quantity from trade_cards where trade_id = any(${tradeIds}::uuid[])`,
    db<{ tradeId: string; side: TradeSide; id: string; uid: string; cardId: string; grade: number; blackLabel: boolean;
         centering: number; corners: number; edges: number; surface: number; quality: number }[]>`
      select ts.trade_id, ts.side, s.id, s.uid, s.card_id, s.grade, s.black_label, s.centering, s.corners, s.edges, s.surface, s.quality
      from trade_slabs ts join slabs s on s.id = ts.slab_id where ts.trade_id = any(${tradeIds}::uuid[])`,
  ]);
  for (const c of cards) views.get(c.tradeId)![c.side].cards[c.cardId] = c.quantity;
  for (const s of slabs) views.get(s.tradeId)![s.side].slabs.push(toSlab(s));
  return views;
}
