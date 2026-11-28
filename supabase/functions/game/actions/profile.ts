import { BIO_MAX_LENGTH, MONTHLY_BOARD_SIZE, USERNAME_COOLDOWN_MS, USERNAME_PATTERN } from "../config/social.ts";
import type { ActionHandler } from "../core/context.ts";
import { fail } from "../core/errors.ts";
import { bannerCardId } from "../domain/banners.ts";
import { championTitleId, championTitleLabel, rewardForRank } from "../domain/monthly.ts";
import { grantCosmetic, registerChampionTitle } from "../repositories/cosmetics.ts";
import { markRewardClaimed, rankOf, topOfMonth } from "../repositories/monthly.ts";
import { updateProfile, type ProfilePatch } from "../repositories/players.ts";
import { findProfileById, findProfileByUsername } from "../repositories/profiles.ts";
import { claimableReward } from "../services/monthly.ts";
import { profileView, profileWithInventory } from "../services/profile-view.ts";
import { giveReward } from "../services/rewards.ts";
import { monthStart } from "../utils/dates.ts";
import { text } from "../utils/validation.ts";

export const setProfile: ActionHandler = async ({ db, player, body }) => {
  const patch: ProfilePatch = {};
  if (body.username !== undefined) {
    const username = text(body.username).trim();
    if (!USERNAME_PATTERN.test(username)) fail("bad_name", "Pseudo invalide : 3 à 24 caractères (lettres, chiffres, . _ -).");
    if (username !== player.username) {
      const elapsed = Date.now() - (player.usernameChangedAt?.getTime() ?? -Infinity);
      if (elapsed < USERNAME_COOLDOWN_MS) {
        const days = Math.ceil((USERNAME_COOLDOWN_MS - elapsed) / 86_400_000);
        fail("name_cooldown", `Tu pourras changer de pseudo dans ${days} jour${days > 1 ? "s" : ""}.`);
      }
      patch.username = username;
      patch.usernameChangedAt = new Date();
    }
  }
  if (body.bio !== undefined) patch.bio = text(body.bio).slice(0, BIO_MAX_LENGTH);
  if (body.is_public !== undefined) patch.isPublic = !!body.is_public;

  try {
    await updateProfile(db, player.id, patch);
  } catch (e) {
    if ((e as { code?: string }).code === "23505") fail("name_taken", "Ce pseudo est déjà pris.");
    throw e;
  }
  return { profile: profileView((await findProfileById(db, player.id))!) };
};

/** A player's public profile (yours when no username is given), with what a trade proposal needs. */
export const profileGet: ActionHandler = async ({ db, player, body, reveal }) => {
  const username = text(body.username).trim();
  const profile = username ? await findProfileByUsername(db, username) : await findProfileById(db, player.id);
  if (!profile || (!profile.isPublic && profile.id !== player.id)) fail("not_found", "Joueur introuvable.");
  const view = await profileWithInventory(db, profile);
  reveal([
    ...view.showcase.map((s) => s.cardId), ...Object.keys(view.collection), ...view.slabs.map((s) => s.cardId),
    ...[bannerCardId(view.banner)].filter((id): id is string => id !== null),
  ]);
  return { profile: view };
};

export const monthlyBoard: ActionHandler = async ({ db, player }) => {
  const [top, claim] = await Promise.all([
    topOfMonth(db, monthStart(), MONTHLY_BOARD_SIZE),
    claimableReward(db, player.id, monthStart(1)),
  ]);
  return {
    month: monthStart().slice(0, 7),
    top: top.map((e) => ({ rank: e.rank, username: e.username, title: e.title, frame: e.frame, avatar_url: e.avatarUrl, graded: e.graded })),
    claim,
  };
};

/** Claims the reward for last month's grading ranking (the first place also gets a title). */
export const claimMonthly: ActionHandler = async ({ db, player }) => {
  const month = monthStart(1);
  const ranking = await rankOf(db, month, player.id);
  if (ranking?.rewardClaimed) fail("already", "Récompense du mois déjà récupérée.");
  const reward = ranking && rewardForRank(ranking.rank);
  if (!ranking || !reward) fail("no_reward", "Pas de récompense pour le mois dernier.");
  if (!(await markRewardClaimed(db, month, player.id))) fail("already", "Récompense du mois déjà récupérée.");

  await giveReward(db, player, { coins: reward.coins, gems: reward.gems });
  if (reward.champion) {
    await registerChampionTitle(db, championTitleId(month), championTitleLabel(month));
    await grantCosmetic(db, player.id, championTitleId(month));
  }
  return { month: month.slice(0, 7), rank: ranking.rank, coins: reward.coins, gems: reward.gems, champ: !!reward.champion };
};
