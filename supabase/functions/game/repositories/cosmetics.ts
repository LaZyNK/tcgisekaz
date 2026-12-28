import type { Db } from "../core/db.ts";
import type { CosmeticOrigin, CosmeticSlot, Rarity } from "../domain/enums.ts";

export interface Cosmetic {
  id: string;
  slot: CosmeticSlot;
  origin: CosmeticOrigin;
  price: number | null;
  label: string | null;
}

// Cosmetics are added by migrations (and monthly champion titles), so a short cache is enough
const CACHE_MS = 60_000;
let cache: { at: number; byId: Map<string, Cosmetic> } | undefined;

export async function loadCosmetics(db: Db): Promise<Map<string, Cosmetic>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.byId;
  const rows = await db<Cosmetic[]>`select id, slot, origin, price, label from cosmetics`;
  cache = { at: Date.now(), byId: new Map(rows.map((c) => [c.id, c])) };
  return cache.byId;
}

/** Looks a cosmetic up, going to the database when the cache has not seen it yet (a new champion title). */
export async function findCosmetic(db: Db, id: string): Promise<Cosmetic | null> {
  const cached = (await loadCosmetics(db)).get(id);
  if (cached) return cached;
  const [row] = await db<Cosmetic[]>`select id, slot, origin, price, label from cosmetics where id = ${id}`;
  return row ?? null;
}

export async function registerChampionTitle(db: Db, id: string, label: string): Promise<void> {
  await db`insert into cosmetics (id, slot, origin, label) values (${id}, 'title', 'monthly_champion', ${label}) on conflict (id) do nothing`;
  cache = undefined;
}

export interface PlayerCosmetics {
  owned: string[];
  equipped: Partial<Record<CosmeticSlot, string>>;
  /** Labels of the owned monthly champion titles (the browser has no static label for them). */
  championLabels: Record<string, string>;
}

export async function getPlayerCosmetics(db: Db, playerId: string): Promise<PlayerCosmetics> {
  const [owned, equipped] = await Promise.all([
    db<{ cosmeticId: string; origin: CosmeticOrigin; label: string | null }[]>`
      select pc.cosmetic_id, c.origin, c.label from player_cosmetics pc join cosmetics c on c.id = pc.cosmetic_id
      where pc.player_id = ${playerId}`,
    db<{ slot: CosmeticSlot; cosmeticId: string }[]>`
      select slot, cosmetic_id from player_equipped_cosmetics where player_id = ${playerId}`,
  ]);
  return {
    owned: owned.map((r) => r.cosmeticId),
    equipped: Object.fromEntries(equipped.map((r) => [r.slot, r.cosmeticId])),
    championLabels: Object.fromEntries(owned.filter((r) => r.origin === "monthly_champion").map((r) => [r.cosmeticId, r.label ?? ""])),
  };
}

export async function ownsCosmetic(db: Db, playerId: string, cosmeticId: string): Promise<boolean> {
  const [row] = await db`select 1 from player_cosmetics where player_id = ${playerId} and cosmetic_id = ${cosmeticId}`;
  return !!row;
}

/** The banners of the boosters that the player does not own yet, with the rarity of the card each one shows. */
export async function drawableBanners(db: Db, playerId: string): Promise<{ id: string; rarity: Rarity }[]> {
  return await db<{ id: string; rarity: Rarity }[]>`
    select c.id, k.rarity from cosmetics c join cards k on c.id = 'banner:a' || k.id
    where c.slot = 'banner' and c.origin = 'draw'
      and not exists (select 1 from player_cosmetics pc where pc.player_id = ${playerId} and pc.cosmetic_id = c.id)
    order by c.id`;
}

/** False when the player already owned it. */
export async function grantCosmetic(db: Db, playerId: string, cosmeticId: string): Promise<boolean> {
  const rows = await db`
    insert into player_cosmetics (player_id, cosmetic_id) values (${playerId}, ${cosmeticId}) on conflict do nothing returning 1`;
  return rows.length > 0;
}

/** False when the player did not own it. An equipped copy is unequipped by the cascade on `player_equipped_cosmetics`. */
export async function revokeCosmetic(db: Db, playerId: string, cosmeticId: string): Promise<boolean> {
  const rows = await db`delete from player_cosmetics where player_id = ${playerId} and cosmetic_id = ${cosmeticId} returning 1`;
  return rows.length > 0;
}

export async function equipCosmetic(db: Db, playerId: string, slot: CosmeticSlot, cosmeticId: string): Promise<void> {
  await db`
    insert into player_equipped_cosmetics (player_id, slot, cosmetic_id) values (${playerId}, ${slot}, ${cosmeticId})
    on conflict (player_id, slot) do update set cosmetic_id = excluded.cosmetic_id`;
}

export async function unequipSlot(db: Db, playerId: string, slot: CosmeticSlot): Promise<void> {
  await db`delete from player_equipped_cosmetics where player_id = ${playerId} and slot = ${slot}`;
}
