import type { Db } from "../core/db.ts";
import { rewardForRank } from "../domain/monthly.ts";
import { rankOf } from "../repositories/monthly.ts";

/** The reward the player can still claim for `month`, or null (not ranked high enough, or already claimed). */
export async function claimableReward(db: Db, playerId: string, month: string) {
  const rank = await rankOf(db, month, playerId);
  const reward = rank && !rank.rewardClaimed ? rewardForRank(rank.rank) : undefined;
  if (!rank || !reward) return null;
  return { month: month.slice(0, 7), rank: rank.rank, graded: rank.graded, coins: reward.coins, gems: reward.gems, champ: !!reward.champion };
}
