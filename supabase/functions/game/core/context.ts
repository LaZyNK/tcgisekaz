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
export type ActionHandler = (ctx: ActionContext) => Promise<ActionResult>;
