import type { AuthUser } from "./auth.ts";
import type { ActionHandler } from "./context.ts";
import { inTransaction } from "./db.ts";
import { GameError } from "./errors.ts";
import { renderNotification } from "../domain/notifications.ts";
import { loadCatalog } from "../repositories/cards.ts";
import { takeNotifications } from "../repositories/notifications.ts";
import { saveWallet } from "../repositories/players.ts";
import { loadOrCreatePlayer } from "../services/onboarding.ts";
import { awardCompletedCards } from "../services/rewards.ts";
import { buildState } from "../services/state.ts";
import { parisDay } from "../utils/dates.ts";
import type { Body } from "../utils/validation.ts";

/**
 * One request = one transaction: load the player (locked), run the action, then settle what every action shares
 * (completed-card rewards, wallet, notifications) and return the fresh state.
 */
export function runAction(user: AuthUser, action: string, body: Body, handler: ActionHandler) {
  return inTransaction(async (tx) => {
    const cards = await loadCatalog(tx);
    const { player, created, imported } = await loadOrCreatePlayer(tx, user, action, body, cards);
    const walletBefore = { ...player };

    let result;
    try {
      result = await tx.savepoint((sp) => handler({ db: sp, user, player, cards, body }));
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
      Object.assign(player, walletBefore);   // the savepoint undid the writes, undo the in-memory ones too
      return { ok: false, error: e.code, message: e.message, state: await buildState(tx, player), now: Date.now(), day: parisDay() };
    }

    const completeGems = await awardCompletedCards(tx, player);
    await saveWallet(tx, player);
    const received = (await takeNotifications(tx, player.id)).map((n) => renderNotification(n, cards));
    return { ok: true, state: await buildState(tx, player), now: Date.now(), day: parisDay(), result, completeGems, created, imported, received };
  });
}
