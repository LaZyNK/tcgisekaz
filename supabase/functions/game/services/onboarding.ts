import type { AuthUser } from "../core/auth.ts";
import type { Db } from "../core/db.ts";
import { FREE_PACK_INTERVAL_MS } from "../config/economy.ts";
import { USERNAME_MAX_LENGTH } from "../config/social.ts";
import { freshInventory, sanitizeGuestImport } from "../domain/guest-import.ts";
import type { CardCatalog, Player } from "../domain/types.ts";
import { addCards } from "../repositories/collection.ts";
import { insertPlayer, lockPlayer, syncIdentity } from "../repositories/players.ts";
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

/**
 * Loads (and locks) the caller's player, creating it on the first request.
 * A guest's offline progress is imported only when the account is created by a `sync`.
 */
export async function loadOrCreatePlayer(db: Db, user: AuthUser, action: string, body: Record<string, unknown>, cards: CardCatalog): Promise<Onboarding> {
  const existing = await lockPlayer(db, user.id);
  if (existing) {
    await syncIdentity(db, user.id, { discordId: user.discordId, avatarUrl: user.avatarUrl });
    return { player: existing, created: false, imported: false };
  }

  const imported = action === "sync" && isRecord(body.guest);
  const start = imported ? sanitizeGuestImport(body.guest, cards) : freshInventory();
  for (const username of usernameCandidates(user)) {
    const player = await insertPlayer(db, {
      id: user.id, discordId: user.discordId, username, avatarUrl: user.avatarUrl,
      coins: start.coins, gems: start.gems, packs: start.packs, nextFreePackAt: new Date(Date.now() + FREE_PACK_INTERVAL_MS),
    });
    if (player) {
      await incrementStats(db, player.id, {});
      await addCards(db, player.id, start.collection);
      await createSlabs(db, player.id, start.slabs);
      return { player, created: true, imported };
    }
    // Nothing inserted: either the username is taken (try the next one) or a concurrent request just created this player
    const concurrent = await lockPlayer(db, user.id);
    if (concurrent) return { player: concurrent, created: false, imported: false };
  }
  throw new Error("no free username found for " + user.id);
}
