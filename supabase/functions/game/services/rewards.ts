import type { Db } from "../core/db.ts";
import { COMPLETE_CARD_GEMS } from "../config/economy.ts";
import { GRADES } from "../config/grading.ts";
import type { Player, Reward } from "../domain/types.ts";
import { recordNewCompletions } from "../repositories/completions.ts";
import { grantCosmetic } from "../repositories/cosmetics.ts";

/** Coins and gems go to the in-memory player (saved at the end of the action); a title is a cosmetic. */
export async function giveReward(db: Db, player: Player, reward: Reward): Promise<void> {
  player.coins += reward.coins ?? 0;
  player.gems += reward.gems ?? 0;
  if (reward.title) await grantCosmetic(db, player.id, reward.title);
}

/** Diamonds owed for the cards that just became complete. The caller credits them: this only records the completions. */
export async function newCompletionGems(db: Db, playerId: string): Promise<number> {
  return (await recordNewCompletions(db, playerId, GRADES.length)) * COMPLETE_CARD_GEMS;
}
