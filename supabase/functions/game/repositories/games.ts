import type { Db } from "../core/db.ts";
import { isUuid } from "../utils/validation.ts";
import type { GameMode } from "../domain/enums.ts";

export type DailyPlays = Record<GameMode, number>;

export async function getPlaysOn(db: Db, playerId: string, day: string): Promise<DailyPlays> {
  const rows = await db<{ mode: GameMode; plays: number }[]>`
    select mode, plays from game_plays where player_id = ${playerId} and play_day = ${day}`;
  const plays: DailyPlays = { pixel: 0, zoom: 0 };
  for (const r of rows) plays[r.mode] = r.plays;
  return plays;
}

export async function recordPlay(db: Db, playerId: string, mode: GameMode, day: string): Promise<void> {
  await db`
    insert into game_plays (player_id, mode, play_day, plays) values (${playerId}, ${mode}, ${day}, 1)
    on conflict (player_id, mode, play_day) do update set plays = game_plays.plays + 1`;
}

export interface Round {
  id: string;
  mode: GameMode;
  cardId: string;
  reward: number;
}

/** Starting a round replaces the player's previous unanswered round of that mode. */
export async function saveRound(db: Db, playerId: string, round: Round): Promise<void> {
  await db`
    insert into game_rounds (id, player_id, mode, card_id, reward) values (${round.id}, ${playerId}, ${round.mode}, ${round.cardId}, ${round.reward})
    on conflict (player_id, mode) do update set id = excluded.id, card_id = excluded.card_id, reward = excluded.reward, created_at = now()`;
}


/** Returns and closes the round, or null when it does not exist (or was already answered). */
export async function takeRound(db: Db, playerId: string, mode: GameMode, roundId: string): Promise<Round | null> {
  if (!isUuid(roundId)) return null;
  const [row] = await db<Round[]>`
    delete from game_rounds where player_id = ${playerId} and mode = ${mode} and id = ${roundId}
    returning id, mode, card_id, reward`;
  return row ?? null;
}
