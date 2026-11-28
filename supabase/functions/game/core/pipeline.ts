import type { AuthUser } from "./auth.ts";
import type { ActionHandler } from "./context.ts";
import { type Db, inTransaction } from "./db.ts";
import { GameError } from "./errors.ts";
import { renderNotification } from "../domain/notifications.ts";
import type { Player } from "../domain/types.ts";
import { loadCatalog } from "../repositories/cards.ts";
import { takeNotifications } from "../repositories/notifications.ts";
import { saveWallet } from "../repositories/players.ts";
import { visibleImages } from "../services/card-images.ts";
import { loadOrCreatePlayer } from "../services/onboarding.ts";
import { awardCompletedCards } from "../services/rewards.ts";
import { buildState } from "../services/state.ts";
import { parisDay } from "../utils/dates.ts";
import type { Body } from "../utils/validation.ts";

/** What every response carries: the player's state and the images the browser may display. */
const snapshot = async (tx: Db, player: Player, revealed: Iterable<string>) => ({
  state: await buildState(tx, player),
  images: await visibleImages(tx, player.id, revealed),
  now: Date.now(),
  day: parisDay(),
});

/**
 * One request = one transaction: load the player (locked), run the action, then settle what every action shares
 * (completed-card rewards, wallet, notifications) and return the fresh state.
 */
export function runAction(user: AuthUser, action: string, body: Body, handler: ActionHandler) {
  return inTransaction(async (tx) => {
    const cards = await loadCatalog(tx);
    const { player, created, imported } = await loadOrCreatePlayer(tx, user, action, body, cards);
    const walletBefore = { ...player };

    const revealed = new Set<string>();
    const reveal = (cardIds: Iterable<string>) => { for (const id of cardIds) revealed.add(id); };
    let result;
    try {
      result = await tx.savepoint((sp) => handler({ db: sp, user, player, cards, body, reveal }));
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
      Object.assign(player, walletBefore);   // the savepoint undid the writes, undo the in-memory ones too
      return { ok: false, error: e.code, message: e.message, ...await snapshot(tx, player, []) };
    }

    const completeGems = await awardCompletedCards(tx, player);
    await saveWallet(tx, player);
    const received = (await takeNotifications(tx, player.id)).map((n) => renderNotification(n, cards));
    return { ok: true, ...await snapshot(tx, player, revealed), result, completeGems, created, imported, received };
  });
}
