import type { Db } from "../core/db.ts";

export async function claimedAchievementIds(db: Db, playerId: string): Promise<Set<string>> {
  const rows = await db<{ achievementId: string }[]>`select achievement_id from player_achievements where player_id = ${playerId}`;
  return new Set(rows.map((r) => r.achievementId));
}

/** False when the reward was already claimed. */
export async function claimAchievement(db: Db, playerId: string, achievementId: string): Promise<boolean> {
  const rows = await db`
    insert into player_achievements (player_id, achievement_id) values (${playerId}, ${achievementId})
    on conflict do nothing returning 1`;
  return rows.length > 0;
}
