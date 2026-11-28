import type { Db } from "../core/db.ts";
import { ACHIEVEMENTS, type AchievementFacts } from "../domain/achievements.ts";
import type { CardCatalog, Player } from "../domain/types.ts";
import { claimedAchievementIds } from "../repositories/achievements.ts";
import { getClaimedBonuses } from "../repositories/bonuses.ts";
import { ownedCardIds } from "../repositories/collection.ts";
import { countCompletions } from "../repositories/completions.ts";
import { loadCosmetics } from "../repositories/cosmetics.ts";
import { summarize } from "../repositories/slabs.ts";
import { getStats } from "../repositories/stats.ts";

export async function loadAchievementFacts(db: Db, player: Player): Promise<AchievementFacts> {
  const [stats, ownedIds, slabs, completedCards, bonuses] = await Promise.all([
    getStats(db, player.id), ownedCardIds(db, player.id), summarize(db, player.id),
    countCompletions(db, player.id), getClaimedBonuses(db, player.id),
  ]);
  return {
    stats, ownedCardIds: ownedIds, hasGemMint: slabs.hasGemMint, hasBlackLabel: slabs.hasBlackLabel,
    completedCards, dailyStreak: player.dailyStreak, bonusesClaimed: bonuses.size,
  };
}

export async function achievementsView(db: Db, player: Player, cards: CardCatalog) {
  const [facts, claimed, cosmetics] = await Promise.all([loadAchievementFacts(db, player), claimedAchievementIds(db, player.id), loadCosmetics(db)]);
  return ACHIEVEMENTS.map((a) => {
    const [cur, max] = a.progress(facts, cards);
    return {
      id: a.id, label: a.label, desc: a.desc, reward: a.reward, cur, max,
      done: claimed.has(a.id), ready: cur >= max && !claimed.has(a.id),
      rewardTitle: a.reward.title ? cosmetics.get(a.reward.title)?.label ?? undefined : undefined,
    };
  });
}
