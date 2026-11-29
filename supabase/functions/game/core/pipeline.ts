import type { AuthUser } from "./auth.ts";
import type { ActionHandler } from "./context.ts";
import { type Db, inTransaction } from "./db.ts";
import { GameError } from "./errors.ts";
import { renderNotification } from "../domain/notifications.ts";
import type { Player } from "../domain/types.ts";
import { loadCatalog } from "../repositories/cards.ts";
import { takeNotifications } from "../repositories/notifications.ts";
import { creditPlayer, saveWallet, walletSnapshot } from "../repositories/players.ts";
import { visibleImages } from "../services/card-images.ts";
import { loadOrCreatePlayer } from "../services/onboarding.ts";
import { newCompletionGems } from "../services/rewards.ts";
import { composeState, loadStateParts, type StateParts } from "../services/state.ts";
import { parisDay } from "../utils/dates.ts";
import type { Body } from "../utils/validation.ts";

/** What every response carries: the player's state and the images the browser may display. */
const view = (player: Player, parts: StateParts, images: Record<string, string>) => ({
  state: composeState(player, parts),
  images,
  now: Date.now(),
  day: parisDay(),
});

/** The state of a player whose action failed, unchanged. */
async function snapshot(tx: Db, player: Player) {
  const [parts, images] = await Promise.all([loadStateParts(tx, player.id), visibleImages(tx, player.id, [])]);
  return view(player, parts, images);
}

/**
 * One request = one transaction: load the player (locked), run the action, then settle what every action shares
 * (completed-card rewards, wallet, notifications) and return the fresh state.
 */
export function runAction(user: AuthUser, action: string, body: Body, handler: ActionHandler) {
  return inTransaction(async (tx) => {
    const cards = await loadCatalog(tx);
    const { player, created, imported } = await loadOrCreatePlayer(tx, user, action, body, cards);
    const walletBefore = { ...player };
    const walletAtStart = walletSnapshot(player);

    const revealed = new Set<string>();
    const reveal = (cardIds: Iterable<string>) => { for (const id of cardIds) revealed.add(id); };
    let result;
    try {
      const context = { db: tx, user, player, cards, body, reveal };
      result = await (handler.readOnly ? handler(context) : tx.savepoint((sp) => handler({ ...context, db: sp })));
    } catch (e) {
      if (!(e instanceof GameError)) throw e;
      Object.assign(player, walletBefore);   // the savepoint undid the writes, undo the in-memory ones too
      return { ok: false, error: e.code, message: e.message, ...await snapshot(tx, player) };
    }

    // None of these statements needs another one's result, so they are sent together: a batch costs a couple of
    // round trips where one statement after the other would cost that many each, and that is most of what a request waits for
    const [completeGems, notifications, parts, images] = await Promise.all([
      newCompletionGems(tx, player.id),
      takeNotifications(tx, player.id),
      loadStateParts(tx, player.id),
      visibleImages(tx, player.id, revealed),
      // The browser polls every minute and reads far more than it writes: rewriting an unchanged row only adds WAL and dead tuples
      walletSnapshot(player) !== walletAtStart ? saveWallet(tx, player) : undefined,
    ]);
    if (completeGems > 0) {
      player.gems += completeGems;
      await creditPlayer(tx, player.id, { gems: completeGems });
    }
    const received = notifications.map((n) => renderNotification(n, cards));
    return { ok: true, ...view(player, parts, images), result, completeGems, created, imported, received };
  });
}
