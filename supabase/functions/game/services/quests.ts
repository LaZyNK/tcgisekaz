import type { Db } from "../core/db.ts";
import type { QuestMetric } from "../domain/enums.ts";
import { dailyQuestsFor, weeklyQuestsFor, type Quest } from "../domain/quests.ts";
import { addProgress, getClaimedKeys, getProgress } from "../repositories/quests.ts";
import { parisDay, weekStart } from "../utils/dates.ts";

/** Counts toward today's and this week's quests. */
export const trackQuest = (db: Db, playerId: string, metric: QuestMetric, amount = 1): Promise<void> =>
  amount > 0 ? addProgress(db, playerId, metric, amount, parisDay(), weekStart()) : Promise.resolve();

export type QuestView = Quest & { progress: number; claimed: boolean; periodStart: string };

export async function activeQuests(db: Db, playerId: string): Promise<{ daily: QuestView[]; weekly: QuestView[]; day: string; week: string }> {
  const day = parisDay(), week = weekStart();
  const [dailyProgress, weeklyProgress, claimed] = await Promise.all([
    getProgress(db, playerId, "daily", day),
    getProgress(db, playerId, "weekly", week),
    getClaimedKeys(db, playerId, [day, week]),
  ]);
  const view = (quests: Quest[], progress: Partial<Record<QuestMetric, number>>, periodStart: string): QuestView[] =>
    quests.map((q) => ({ ...q, periodStart, progress: Math.min(q.target, progress[q.metric] ?? 0), claimed: claimed.has(`${q.id}@${periodStart}`) }));
  return {
    daily: view(dailyQuestsFor(day), dailyProgress, day),
    weekly: view(weeklyQuestsFor(week), weeklyProgress, week),
    day, week,
  };
}
