export type ErrorCode =
  | "unauthorized" | "forbidden" | "bad_request" | "server" | "busy" | "error"
  | "no_coins" | "no_gems" | "no_pack" | "no_plays" | "no_round"
  | "bad_card" | "bad_name" | "bad_price" | "missing" | "no_dup" | "not_owned"
  | "already" | "daily_taken" | "not_ready" | "no_reward" | "expired"
  | "name_cooldown" | "name_taken" | "not_found" | "too_many" | "unavailable";

/** A rule violation the player should read about; the whole action is rolled back. */
export class GameError extends Error {
  constructor(public readonly code: ErrorCode, message: string) {
    super(message);
  }
}

export function fail(code: ErrorCode, message: string): never {
  throw new GameError(code, message);
}
