import type { ActionHandler } from "../core/context.ts";
import { fail } from "../core/errors.ts";
import { ACHIEVEMENTS } from "../domain/achievements.ts";
import { claimAchievement as markAchievementClaimed, claimedAchievementIds } from "../repositories/achievements.ts";
import { claimQuest as markQuestClaimed } from "../repositories/quests.ts";
import { findCosmetic } from "../repositories/cosmetics.ts";
import { achievementsView, loadAchievementFacts } from "../services/achievements.ts";
import { activeQuests } from "../services/quests.ts";
import { giveReward } from "../services/rewards.ts";
import { weekStart } from "../utils/dates.ts";
import { text } from "../utils/validation.ts";

export const achievementsGet: ActionHandler = async ({ db, player, cards }) => ({
  achievements: await achievementsView(db, player, cards),
});

export const claimAchievement: ActionHandler = async ({ db, player, cards, body }) => {
  const achievement = ACHIEVEMENTS.find((a) => a.id === text(body.id));
  if (!achievement) fail("bad_request", "Succès inconnu.");
  if ((await claimedAchievementIds(db, player.id)).has(achievement.id)) fail("already", "Récompense déjà récupérée.");
  const [current, target] = achievement.progress(await loadAchievementFacts(db, player), cards);
  if (current < target) fail("not_ready", "Succès pas encore accompli.");
  if (!(await markAchievementClaimed(db, player.id, achievement.id))) fail("already", "Récompense déjà récupérée.");

  await giveReward(db, player, achievement.reward);
  const title = achievement.reward.title ? (await findCosmetic(db, achievement.reward.title))?.label ?? null : null;
  return { reward: achievement.reward, title, achievements: await achievementsView(db, player, cards) };
};

export const questsGet: ActionHandler = async ({ db, player }) => ({ quests: await activeQuests(db, player.id) });

export const claimQuest: ActionHandler = async ({ db, player, body }) => {
  const id = text(body.id);
  const quests = await activeQuests(db, player.id);
  const quest = [...quests.daily, ...quests.weekly].find((q) => q.id === id);
  if (!quest) fail("bad_request", "Quête inconnue.");
  if (quest.claimed) fail("already", "Récompense déjà récupérée.");
  if (quest.progress < quest.target) fail("not_ready", "Quête pas encore terminée.");
  if (!(await markQuestClaimed(db, player.id, quest.id, quest.periodStart, weekStart()))) fail("already", "Récompense déjà récupérée.");

  await giveReward(db, player, { coins: quest.coins, gems: quest.gems });
  return { reward: { coins: quest.coins ?? 0, gems: quest.gems ?? 0 }, quests: await activeQuests(db, player.id) };
};
