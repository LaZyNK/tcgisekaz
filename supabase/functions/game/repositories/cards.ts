import type { Db } from "../core/db.ts";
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
