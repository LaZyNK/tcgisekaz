import { DISCORD_LOGIN_BONUS, SERVER_JOIN_BONUS } from "../config/economy.ts";
import type { ActionHandler } from "../core/context.ts";
import { fail } from "../core/errors.ts";
import { claimBonus, getClaimedBonuses } from "../repositories/bonuses.ts";
import { isGuildMember } from "../services/discord.ts";

export const claimDiscordBonus: ActionHandler = async ({ db, user, player }) => {
  if (!user.discordId) fail("error", "Compte non lié à Discord.");
  if (!(await claimBonus(db, player.id, "discord_login"))) return { status: "already" };
  player.coins += DISCORD_LOGIN_BONUS.coins;
  player.gems += DISCORD_LOGIN_BONUS.gems;
  return { status: "ok", ...DISCORD_LOGIN_BONUS };
};

/** Paid once, to members of the Discord server. */
export const claimServerBonus: ActionHandler = async ({ db, user, player }) => {
  if (!user.discordId) fail("error", "Compte non lié à Discord.");
  if ((await getClaimedBonuses(db, player.id)).has("server_join")) return { status: "already" };
  if (!(await isGuildMember(user.discordId))) return { status: "not_member" };
  if (!(await claimBonus(db, player.id, "server_join"))) return { status: "already" };
  player.coins += SERVER_JOIN_BONUS.coins;
  player.gems += SERVER_JOIN_BONUS.gems;
  return { status: "ok", ...SERVER_JOIN_BONUS };
};
