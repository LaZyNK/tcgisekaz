import type { Db } from "../core/db.ts";

export async function addGraded(db: Db, month: string, playerId: string, amount: number): Promise<void> {
  await db`
    insert into monthly_grading (month, player_id, graded) values (${month}, ${playerId}, ${amount})
    on conflict (month, player_id) do update set graded = monthly_grading.graded + excluded.graded, updated_at = now()`;
}

// Ties are broken in favor of whoever reached the score first. Hidden players are not ranked at all (not just not shown):
// they must not take a rank, and its prize, from the players below them.
const RANKED = (db: Db, month: string) => db`
  select g.player_id, g.graded, g.reward_claimed_at, row_number() over (order by g.graded desc, g.updated_at asc) as rank
  from monthly_grading g join players p on p.id = g.player_id
  where g.month = ${month} and g.graded > 0 and not p.leaderboard_hidden`;

export interface BoardEntry {
  rank: number;
  graded: number;
  username: string;
  title: string | null;
  frame: string | null;
  avatarUrl: string | null;
}

/** Public players among the first `size` ranks (private players keep their rank but are not shown, hidden ones have none). */
export async function topOfMonth(db: Db, month: string, size: number): Promise<BoardEntry[]> {
  return await db<BoardEntry[]>`
    with ranked as (${RANKED(db, month)})
    select r.rank, r.graded, p.username, ap.title, ap.frame, p.avatar_url
    from ranked r
    join players p on p.id = r.player_id and p.is_public
    join player_appearance ap on ap.player_id = p.id
    where r.rank <= ${size} order by r.rank`;
}

export interface MonthlyRank {
  rank: number;
  graded: number;
  rewardClaimed: boolean;
}

export async function rankOf(db: Db, month: string, playerId: string): Promise<MonthlyRank | null> {
  const [row] = await db<MonthlyRank[]>`
    with ranked as (${RANKED(db, month)})
    select rank, graded, reward_claimed_at is not null as reward_claimed from ranked where player_id = ${playerId}`;
  return row ?? null;
}

/** False when the reward was already claimed (or there is nothing to claim). */
export async function markRewardClaimed(db: Db, month: string, playerId: string): Promise<boolean> {
  const rows = await db`
    update monthly_grading set reward_claimed_at = now()
    where month = ${month} and player_id = ${playerId} and reward_claimed_at is null returning 1`;
  return rows.length > 0;
}
