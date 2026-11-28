import type { Db } from "../core/db.ts";
import type { QuestMetric, QuestPeriod } from "../domain/enums.ts";

export type QuestProgress = Partial<Record<QuestMetric, number>>;

export async function getProgress(db: Db, playerId: string, period: QuestPeriod, periodStart: string): Promise<QuestProgress> {
  const rows = await db<{ metric: QuestMetric; value: number }[]>`
    select metric, value from quest_progress
    where player_id = ${playerId} and period = ${period} and period_start = ${periodStart}`;
  return Object.fromEntries(rows.map((r) => [r.metric, r.value]));
}

/** Adds to the current day and week at once, and drops the periods that are over. */
export async function addProgress(db: Db, playerId: string, metric: QuestMetric, amount: number, day: string, weekStart: string): Promise<void> {
  await db`
    with stale as (
      delete from quest_progress where player_id = ${playerId}
        and ((period = 'daily' and period_start < ${day}::date) or (period = 'weekly' and period_start < ${weekStart}::date))
      returning 1)
    insert into quest_progress (player_id, period, period_start, metric, value)
    values (${playerId}, 'daily', ${day}, ${metric}, ${amount}), (${playerId}, 'weekly', ${weekStart}, ${metric}, ${amount})
    on conflict (player_id, period, period_start, metric) do update set value = quest_progress.value + excluded.value`;
}

/** `questId@periodStart` of every reward already claimed in the given periods. */
export async function getClaimedKeys(db: Db, playerId: string, periodStarts: string[]): Promise<Set<string>> {
  const rows = await db<{ questId: string; periodStart: string }[]>`
    select quest_id, period_start from quest_claims
    where player_id = ${playerId} and period_start = any(${periodStarts}::date[])`;
  return new Set(rows.map((r) => `${r.questId}@${r.periodStart}`));
}

/** False when the reward was already claimed. */
export async function claimQuest(db: Db, playerId: string, questId: string, periodStart: string, weekStart: string): Promise<boolean> {
  const rows = await db`
    with stale as (delete from quest_claims where player_id = ${playerId} and period_start < ${weekStart}::date returning 1),
    claimed as (
      insert into quest_claims (player_id, quest_id, period_start) values (${playerId}, ${questId}, ${periodStart})
      on conflict do nothing returning 1)
    select 1 from claimed`;
  return rows.length > 0;
}
