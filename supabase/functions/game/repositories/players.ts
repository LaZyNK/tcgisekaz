import type { Db } from "../core/db.ts";
import type { Player } from "../domain/types.ts";

/** Reads a player and locks the row until the end of the transaction: the player's actions are serialized. */
export async function lockPlayer(db: Db, id: string): Promise<Player | null> {
  const [row] = await db<Player[]>`select * from players where id = ${id} for update`;
  return row ?? null;
}

/** Locks several players in id order, so two players acting on each other cannot deadlock for long. */
export async function lockPlayers(db: Db, ids: string[]): Promise<void> {
  await db`select id from players where id = any(${ids}::uuid[]) order by id for update`;
}

export interface NewPlayer {
  id: string;
  discordId: string | null;
  username: string;
  avatarUrl: string | null;
  coins: number;
  gems: number;
  packs: number;
  nextFreePackAt: Date;
}

/** Null when the id or the username is already taken (the caller tells which one). */
export async function insertPlayer(db: Db, p: NewPlayer): Promise<Player | null> {
  const [row] = await db<Player[]>`
    insert into players (id, discord_id, username, avatar_url, coins, gems, packs, next_free_pack_at)
    values (${p.id}, ${p.discordId}, ${p.username}, ${p.avatarUrl}, ${p.coins}, ${p.gems}, ${p.packs}, ${p.nextFreePackAt})
    on conflict do nothing
    returning *`;
  return row ?? null;
}

/** The fields `saveWallet` persists, as one comparable value: lets the pipeline skip the write when nothing changed. */
export const walletSnapshot = (p: Player): string =>
  JSON.stringify([p.coins, p.gems, p.packs, p.nextFreePackAt.getTime(), p.lastDailyOn, p.dailyStreak]);

/** Persists the wallet and daily-bonus fields handlers change in memory. */
export async function saveWallet(db: Db, p: Player): Promise<void> {
  await db`
    update players set coins = ${p.coins}, gems = ${p.gems}, packs = ${p.packs}, next_free_pack_at = ${p.nextFreePackAt},
      last_daily_on = ${p.lastDailyOn}, daily_streak = ${p.dailyStreak}, updated_at = now()
    where id = ${p.id}`;
}

/** Credits another player's wallet (sale proceeds, ...). Both rows must have been locked by the caller. */
export async function creditPlayer(db: Db, id: string, amount: { coins?: number; gems?: number }): Promise<void> {
  await db`update players set coins = coins + ${amount.coins ?? 0}, gems = gems + ${amount.gems ?? 0} where id = ${id}`;
}

/** The candidates nobody has taken yet. Case is ignored, like the unique index on usernames. */
export async function freeUsernames(db: Db, candidates: string[]): Promise<string[]> {
  const rows = await db<{ name: string }[]>`
    select lower(username) as name from players where lower(username) = any(${candidates.map((c) => c.toLowerCase())}::text[])`;
  const taken = new Set(rows.map((r) => r.name));
  return candidates.filter((c) => !taken.has(c.toLowerCase()));
}

export async function usernameExists(db: Db, username: string): Promise<boolean> {
  const [row] = await db`select 1 from players where lower(username) = lower(${username})`;
  return !!row;
}

export interface ProfilePatch {
  username?: string;
  usernameChangedAt?: Date;
  bio?: string;
  isPublic?: boolean;
}

export async function updateProfile(db: Db, id: string, patch: ProfilePatch): Promise<void> {
  const columns = Object.keys(patch);
  if (!columns.length) return;
  await db`update players set ${db(patch, columns)}, updated_at = now() where id = ${id}`;
}

/** Keeps the Discord identity in sync with the auth provider (avatar and id can change). */
export async function syncIdentity(db: Db, id: string, identity: { discordId: string | null; avatarUrl: string | null }): Promise<void> {
  await db`
    update players set discord_id = coalesce(${identity.discordId}, discord_id), avatar_url = coalesce(${identity.avatarUrl}, avatar_url)
    where id = ${id} and (discord_id is distinct from coalesce(${identity.discordId}, discord_id)
                          or avatar_url is distinct from coalesce(${identity.avatarUrl}, avatar_url))`;
}
