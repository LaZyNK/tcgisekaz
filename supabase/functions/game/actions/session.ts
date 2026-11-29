import type { ActionHandler } from "../core/context.ts";
import { achievementsView } from "../services/achievements.ts";
import { activeQuests } from "../services/quests.ts";
import { countPending } from "../repositories/trades.ts";
import { claimDiscordBonus } from "./bonuses.ts";
import { marketBrowse } from "./market.ts";
import { tradesList } from "./trading.ts";

/**
 * What the browser needs right after signing in, in one request instead of four (sync, quests_get, achievements_get,
 * claim_discord_bonus): creating the account is done by the pipeline, the login bonus is claimed here (once), and the
 * data behind the badges comes along. Statements run one after the other, see loadStateParts.
 */
export const login: ActionHandler = async (ctx) => {
  const { db, user, player, cards } = ctx;
  const bonus = user.discordId ? await claimDiscordBonus(ctx) : null;
  const pendingTrades = await countPending(db, player.id, "recipient");
  const quests = await activeQuests(db, player.id);
  const achievements = await achievementsView(db, player, cards);
  return { pendingTrades, quests, achievements, bonus };
};

/** The two lists of the quests tab, in one request. */
export const progressionGet: ActionHandler = async ({ db, player, cards }) => {
  const quests = await activeQuests(db, player.id);
  const achievements = await achievementsView(db, player, cards);
  return { quests, achievements };
};

/** The two lists of the trade tab (my trades, the public market), in one request. */
export const tradeHub: ActionHandler = async (ctx) => {
  const trades = await tradesList(ctx);
  const market = await marketBrowse(ctx);
  return { trades, market };
};
