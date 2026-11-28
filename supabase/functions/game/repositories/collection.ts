import type { Db } from "../core/db.ts";
import type { CardCounts } from "../domain/types.ts";

export async function getCollection(db: Db, playerId: string): Promise<CardCounts> {
  const rows = await db<{ cardId: string; quantity: number }[]>`
    select card_id, quantity from player_cards where player_id = ${playerId}`;
  return Object.fromEntries(rows.map((r) => [r.cardId, r.quantity]));
}

export async function getQuantities(db: Db, playerId: string, cardIds: string[]): Promise<CardCounts> {
  if (!cardIds.length) return {};
  const rows = await db<{ cardId: string; quantity: number }[]>`
    select card_id, quantity from player_cards where player_id = ${playerId} and card_id = any(${cardIds}::text[])`;
  return Object.fromEntries(rows.map((r) => [r.cardId, r.quantity]));
}

export async function addCards(db: Db, playerId: string, cards: CardCounts): Promise<void> {
  const ids = Object.keys(cards);
  if (!ids.length) return;
  await db`
    insert into player_cards (player_id, card_id, quantity)
    select ${playerId}, t.card_id, t.qty from unnest(${ids}::text[], ${ids.map((id) => cards[id])}::int[]) as t(card_id, qty)
    on conflict (player_id, card_id) do update set quantity = player_cards.quantity + excluded.quantity`;
}

/**
 * Removes copies (a row disappears when it reaches zero). Returns false when some copies are missing:
 * the caller must then abort, as the copies that were available have already been removed.
 */
export async function removeCards(db: Db, playerId: string, cards: CardCounts): Promise<boolean> {
  const ids = Object.keys(cards);
  if (!ids.length) return true;
  const [{ n }] = await db<{ n: number }[]>`
    with wanted as (select * from unnest(${ids}::text[], ${ids.map((id) => cards[id])}::int[]) as t(card_id, qty)),
    decremented as (
      update player_cards pc set quantity = pc.quantity - w.qty from wanted w
      where pc.player_id = ${playerId} and pc.card_id = w.card_id and pc.quantity > w.qty returning 1),
    emptied as (
      delete from player_cards pc using wanted w
      where pc.player_id = ${playerId} and pc.card_id = w.card_id and pc.quantity = w.qty returning 1)
    select ((select count(*) from decremented) + (select count(*) from emptied))::int as n`;
  return n === ids.length;
}

/** Every card the player has, as a normal copy or as a slab. */
export async function ownedCardIds(db: Db, playerId: string): Promise<Set<string>> {
  const rows = await db<{ cardId: string }[]>`
    select card_id from player_cards where player_id = ${playerId}
    union select card_id from slabs where owner_id = ${playerId}`;
  return new Set(rows.map((r) => r.cardId));
}
