import type { ActionHandler } from "../core/context.ts";
import { countPending } from "../repositories/trades.ts";

/** Called at login: creating the player is done by the pipeline, this just reports the pending proposals. */
export const sync: ActionHandler = async ({ db, player }) => ({
  pendingTrades: await countPending(db, player.id, "recipient"),
});
