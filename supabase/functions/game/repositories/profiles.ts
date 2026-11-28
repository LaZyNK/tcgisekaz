import type { Db } from "../core/db.ts";

export interface ProfileRecord {
  id: string;
  username: string;
  isPublic: boolean;
  bio: string | null;
  avatarUrl: string | null;
  usernameChangedAt: Date | null;
  level: number;
  score: number;
  uniqueCards: number;
  totalCards: number;
  gradedCount: number;
  bestGrade: number;
  gradedPairs: number;
  completeCards: number;
  title: string | null;
  banner: string | null;
  frame: string | null;
  showcase: { cardId: string; grade: number; bl: boolean }[];
}

const profiles = (db: Db) => db`
  select p.id, p.username, p.is_public, p.bio, p.avatar_url, p.username_changed_at,
    pr.level, pr.score, pr.unique_cards, pr.total_cards, pr.graded_count, pr.best_grade, pr.graded_pairs, pr.complete_cards,
    ap.title, ap.banner, ap.frame, sc.showcase
  from players p
  join player_progress pr on pr.player_id = p.id
  join player_appearance ap on ap.player_id = p.id
  join player_showcase sc on sc.player_id = p.id`;

export async function findProfileById(db: Db, id: string): Promise<ProfileRecord | null> {
  const [row] = await db<ProfileRecord[]>`${profiles(db)} where p.id = ${id}`;
  return row ?? null;
}

export async function findProfileByUsername(db: Db, username: string): Promise<ProfileRecord | null> {
  if (!username) return null;
  const [row] = await db<ProfileRecord[]>`${profiles(db)} where lower(p.username) = lower(${username})`;
  return row ?? null;
}
