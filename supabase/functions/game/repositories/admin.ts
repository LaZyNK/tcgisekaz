import type { Db } from "../core/db.ts";
import type { PlayerRole } from "../domain/enums.ts";
import type { Player } from "../domain/types.ts";
import { isUuid } from "../utils/validation.ts";

/** A row of the player list. */
export interface AdminPlayerSummary {
  id: string;
  username: string;
  role: PlayerRole;
  discordId: string | null;
  coins: number;
  gems: number;
  packs: number;
  isPublic: boolean;
  leaderboardHidden: boolean;
  createdAt: Date;
}

/** Everything an admin sees about a player's account (the inventory comes from the other repositories). */
export interface AdminPlayerRow extends AdminPlayerSummary {
  avatarUrl: string | null;
  bio: string | null;
  usernameChangedAt: Date | null;
  nextFreePackAt: Date;
  lastDailyOn: string | null;
  dailyStreak: number;
}

/** What `updatePlayer` accepts. `role` is not in it, and cannot be: see `EDITABLE`. */
export interface AdminPlayerPatch {
  username?: string;
  bio?: string;
  isPublic?: boolean;
  leaderboardHidden?: boolean;
  coins?: number;
  gems?: number;
  packs?: number;
}

/** The only columns an admin can write. Anything else in a patch is ignored, whatever the caller passes. */
const EDITABLE = ["username", "bio", "isPublic", "leaderboardHidden", "coins", "gems", "packs"] as const;

/** A uuid is an exact id, anything else matches a username (part of it, case ignored) or a Discord id. */
const matching = (db: Db, query: string) => {
  if (!query) return db``;
  if (isUuid(query)) return db`where id = ${query}`;
  const pattern = "%" + query.replace(/[\\%_]/g, "\\$&") + "%";
  return db`where username ilike ${pattern} or discord_id = ${query}`;
};

/** Newest accounts first. The count and the page are two statements, one after the other (see loadStateParts). */
export async function searchPlayers(db: Db, query: string, offset: number, limit: number) {
  const players = await db<AdminPlayerSummary[]>`
    select id, username, role, discord_id, coins, gems, packs, is_public, leaderboard_hidden, created_at
    from players ${matching(db, query)} order by created_at desc, id limit ${limit} offset ${offset}`;
  const [{ total }] = await db<{ total: number }[]>`select count(*)::int as total from players ${matching(db, query)}`;
  return { players, total };
}

export async function findPlayerForAdmin(db: Db, id: string): Promise<AdminPlayerRow | null> {
  const [row] = await db<AdminPlayerRow[]>`
    select id, username, role, discord_id, avatar_url, bio, is_public, leaderboard_hidden, username_changed_at, coins, gems, packs,
      next_free_pack_at, last_daily_on, daily_streak, created_at
    from players where id = ${id}`;
  return row ?? null;
}

/** Writes the editable fields of `patch` (at least one is required) and returns the player as it is now. */
export async function updatePlayer(db: Db, id: string, patch: AdminPlayerPatch): Promise<Player> {
  const columns = EDITABLE.filter((column) => patch[column] !== undefined);
  if (!columns.length) throw new Error("updatePlayer needs at least one field to write");
  const [row] = await db<Player[]>`update players set ${db(patch, columns)}, updated_at = now() where id = ${id} returning *`;
  return row;
}

export async function countSlabs(db: Db, ownerId: string): Promise<number> {
  const [{ n }] = await db<{ n: number }[]>`select count(*)::int as n from slabs where owner_id = ${ownerId}`;
  return n;
}
