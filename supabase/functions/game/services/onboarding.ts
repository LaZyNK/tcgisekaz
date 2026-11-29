import type { AuthUser } from "../core/auth.ts";
import type { Db } from "../core/db.ts";
import { FREE_PACK_INTERVAL_MS } from "../config/economy.ts";
import { USERNAME_MAX_LENGTH } from "../config/social.ts";
import { freshInventory, sanitizeGuestImport } from "../domain/guest-import.ts";
import type { CardCatalog, Player } from "../domain/types.ts";
import { addCards } from "../repositories/collection.ts";
import { freeUsernames, insertPlayer, lockPlayer, syncIdentity } from "../repositories/players.ts";
import { createSlabs } from "../repositories/slabs.ts";
import { incrementStats } from "../repositories/stats.ts";
import { isRecord } from "../utils/validation.ts";

export interface Onboarding {
  player: Player;
  created: boolean;
  imported: boolean;
}

const MAX_USERNAME_ATTEMPTS = 1000;

/** Usernames are unique: the Discord name is the first choice, then it gets a numeric suffix. */
function* usernameCandidates(user: AuthUser): Generator<string> {
  let base = user.displayName.replace(/[^A-Za-z0-9._-]/g, "");
  if (base.length < 3) base = "Joueur" + user.id.replace(/-/g, "").slice(0, 4);
  base = base.slice(0, USERNAME_MAX_LENGTH);
  yield base;
  for (let n = 1; n < MAX_USERNAME_ATTEMPTS; n++) {
    const suffix = String(n);
    yield base.slice(0, USERNAME_MAX_LENGTH - suffix.length) + suffix;
  }
}

const USERNAME_SEARCH_BATCH = 50;

/** The next `count` candidates (the generator stays open: breaking out of a `for...of` would close it). */
function take(names: Iterator<string>, count: number): string[] {
  const batch: string[] = [];
  while (batch.length < count) {
    const next = names.next();
    if (next.done) break;
    batch.push(next.value);
  }
  return batch;
}

// Same rule as syncIdentity: a value the token does not carry never erases the stored one
const replaces = (incoming: string | null, stored: string | null) => incoming !== null && incoming !== stored;

/**
 * Loads (and locks) the caller's player, creating it on the first request.
 * A guest's offline progress is imported only when the account is created by a `sync` or a `login`.
 */
export async function loadOrCreatePlayer(db: Db, user: AuthUser, action: string, body: Record<string, unknown>, cards: CardCatalog): Promise<Onboarding> {
  const existing = await lockPlayer(db, user.id);
  if (existing) {
    // The identity almost never changes: skip the round trip on every other request
    if (replaces(user.discordId, existing.discordId) || replaces(user.avatarUrl, existing.avatarUrl)) {
      await syncIdentity(db, user.id, { discordId: user.discordId, avatarUrl: user.avatarUrl });
    }
    return { player: existing, created: false, imported: false };
  }

  const imported = (action === "sync" || action === "login") && isRecord(body.guest);
  const start = imported ? sanitizeGuestImport(body.guest, cards) : freshInventory();
  const names = usernameCandidates(user);
  // The Discord name is almost always free, so it is tried alone first. Only when it is taken do we look for a free name
  // among the next candidates in one query, instead of paying an insert and a lock for every name that is taken.
  let tryNow = take(names, 1);
  while (tryNow.length) {
    for (const username of tryNow) {
      const player = await insertPlayer(db, {
        id: user.id, discordId: user.discordId, username, avatarUrl: user.avatarUrl,
        coins: start.coins, gems: start.gems, packs: start.packs, nextFreePackAt: new Date(Date.now() + FREE_PACK_INTERVAL_MS),
      });
      if (player) {
        await Promise.all([incrementStats(db, player.id, {}), addCards(db, player.id, start.collection), createSlabs(db, player.id, start.slabs)]);
        return { player, created: true, imported };
      }
      // Nothing inserted: either the username is taken or a concurrent request just created this player
      const concurrent = await lockPlayer(db, user.id);
      if (concurrent) return { player: concurrent, created: false, imported: false };
    }
    tryNow = await nextFreeNames(db, names);
  }
  throw new Error("no free username found for " + user.id);
}

/** The next candidates that are free (empty once every candidate has been used up). */
async function nextFreeNames(db: Db, names: Iterator<string>): Promise<string[]> {
  for (let batch = take(names, USERNAME_SEARCH_BATCH); batch.length; batch = take(names, USERNAME_SEARCH_BATCH)) {
    const free = await freeUsernames(db, batch);
    if (free.length) return free;
  }
  return [];
}
