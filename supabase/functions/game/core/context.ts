import type { AuthUser } from "./auth.ts";
import type { Db } from "./db.ts";
import type { CardCatalog, Player } from "../domain/types.ts";
import type { Body } from "../utils/validation.ts";

/**
 * Everything an action needs. `db` is the request's transaction (a savepoint while the action runs):
 * if the action fails, none of its changes are kept.
 * `player` is locked for the whole request; its wallet fields can be changed in memory and are saved at the end.
 */
export interface ActionContext {
  db: Db;
  user: AuthUser;
  player: Player;
  cards: CardCatalog;
  body: Body;
  /** Declares the cards this action shows to the player: their images are sent along with the response. */
  reveal: (cardIds: Iterable<string>) => void;
}

export type ActionResult = Record<string, unknown>;
export type ActionHandler = ((ctx: ActionContext) => Promise<ActionResult>) & {
  /** Set by `readOnly`: the handler never writes, so there is nothing to undo and the pipeline skips its savepoint. */
  readOnly?: true;
};

/**
 * Declares that a handler never writes anything. Its savepoint (two round trips, there only to undo writes when the
 * action fails) is then skipped, which matters for the most frequent requests: the minute poll and the reads.
 * A test checks that no handler marked here changes the database.
 */
export const readOnly = (handler: ActionHandler): ActionHandler => Object.assign(handler, { readOnly: true as const });
