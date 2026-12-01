import type { Db } from "../core/db.ts";
import type { CardFields } from "../domain/catalog.ts";
import type { Card, CardCatalog } from "../domain/types.ts";

// The catalog changes with content releases, not with gameplay: a short cache avoids a query per request
const CACHE_MS = 60_000;
let cache: { at: number; catalog: CardCatalog } | undefined;

export async function loadCatalog(db: Db): Promise<CardCatalog> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.catalog;
  const rows = await db<(Omit<Card, "handmade"> & { handmade: boolean | null })[]>`
    select id, name, rarity, edition, series, handmade from cards`;
  if (!rows.length) throw new Error("the cards table is empty");
  const list: Card[] = rows.map((c) => ({ ...c, handmade: !!c.handmade }));
  const catalog = { list, byId: new Map(list.map((c) => [c.id, c])) };
  cache = { at: Date.now(), catalog };
  return catalog;
}

/** Forgets the cached catalog in this instance (the others catch up within `CACHE_MS`). */
export function invalidateCatalog(): void {
  cache = undefined;
}

/** A card of the catalog as an admin sees it. */
export interface CatalogEntry extends CardFields {
  /** The image file has been uploaded (until then the browser draws the emoji and gradient). */
  hasImage: boolean;
  /** Someone holds a copy or a slab of it. */
  inUse: boolean;
}

/** Every card, read from the table (not the cache). */
export async function listCatalog(db: Db): Promise<CatalogEntry[]> {
  return await db<CatalogEntry[]>`
    select c.id, c.name, c.rarity, c.edition, c.series, coalesce(c.handmade, false) as handmade, c.emoji, c.bg,
      coalesce(i.uploaded_at is not null, false) as has_image,
      (exists (select 1 from player_cards where card_id = c.id) or exists (select 1 from slabs where card_id = c.id)) as in_use
    from cards c left join card_images i on i.card_id = c.id
    order by c.id`;
}

/** The card's image file name is assigned by a trigger. */
export async function insertCard(db: Db, c: CardFields): Promise<void> {
  await db`
    insert into cards (id, name, rarity, edition, series, handmade, emoji, bg)
    values (${c.id}, ${c.name}, ${c.rarity}, ${c.edition}, ${c.series}, ${c.handmade}, ${c.emoji}, ${c.bg})`;
}

/** False when there is no such card. */
export async function updateCard(db: Db, c: CardFields): Promise<boolean> {
  const rows = await db`
    update cards set name = ${c.name}, rarity = ${c.rarity}, edition = ${c.edition}, series = ${c.series},
      handmade = ${c.handmade}, emoji = ${c.emoji}, bg = ${c.bg}
    where id = ${c.id} returning 1`;
  return rows.length > 0;
}

/**
 * Gives a card a new id. Every table that refers to it follows (ON UPDATE CASCADE, see the card_renumber migration).
 * False when there is no such card; fails with a unique violation (23505) when the new id is taken.
 */
export async function renumberCard(db: Db, id: string, newId: string): Promise<boolean> {
  const rows = await db`update cards set id = ${newId} where id = ${id} returning 1`;
  return rows.length > 0;
}

/** Cosmetics named after a card (`banner:a101` shows the art of card 101): they would show another card once renumbered. */
export async function cosmeticsNamedAfter(db: Db, id: string): Promise<string[]> {
  const rows = await db<{ id: string }[]>`select id from cosmetics where id = ${"banner:a" + id}`;
  return rows.map((r) => r.id);
}

/** False when there is no such card. Fails with a foreign key error (23503) when something still refers to it. */
export async function deleteCard(db: Db, id: string): Promise<boolean> {
  const rows = await db`delete from cards where id = ${id} returning 1`;
  return rows.length > 0;
}

/** Read from the table, not the cache: a card created a moment ago in another instance is there. */
export async function cardExists(db: Db, id: string): Promise<boolean> {
  const [row] = await db`select 1 from cards where id = ${id}`;
  return !!row;
}
