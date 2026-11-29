import { ADMIN_SHEET_SLAB_LIMIT } from "../config/admin.ts";
import type { Db } from "../core/db.ts";
import { slabView } from "../domain/slabs.ts";
import { countSlabs, findPlayerForAdmin } from "../repositories/admin.ts";
import { getCollection } from "../repositories/collection.ts";
import { getPlayerCosmetics, loadCosmetics } from "../repositories/cosmetics.ts";
import { listOwned } from "../repositories/slabs.ts";
import { getStats } from "../repositories/stats.ts";

/**
 * What an admin sees of one player: the account, and everything the player owns. Null when there is no such player.
 * One statement at a time, on purpose (see loadStateParts): the slabs are the bulk of it.
 */
export async function playerSheet(db: Db, id: string) {
  const player = await findPlayerForAdmin(db, id);
  if (!player) return null;
  const stats = await getStats(db, id);
  const collection = await getCollection(db, id);
  const slabs = (await listOwned(db, id, ADMIN_SHEET_SLAB_LIMIT)).map(slabView);
  const slabCount = await countSlabs(db, id);
  const owned = await getPlayerCosmetics(db, id);
  const catalog = [...(await loadCosmetics(db)).values()];
  return {
    player, stats, collection, slabs, slabCount,
    cosmetics: { owned: owned.owned, equipped: owned.equipped, catalog },
  };
}
