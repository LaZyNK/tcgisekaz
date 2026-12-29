import { type ActionHandler, readOnly } from "../core/context.ts";
import { adminActions } from "./admin.ts";
import { claimDiscordBonus, claimServerBonus } from "./bonuses.ts";
import { buyCosmetic, drawBanner, equip } from "./cosmetics.ts";
import { grade, recycle } from "./grading.ts";
import { marketBrowse, marketBuy, marketCancel, marketList } from "./market.ts";
import { bet, gameAnswer, gameStart } from "./minigames.ts";
import { buyPack, claimDaily, freePack, openPack, skipTimer } from "./packs.ts";
import { monthlyBoard, claimMonthly, profileGet, setProfile } from "./profile.ts";
import { achievementsGet, claimAchievement, claimQuest, questsGet } from "./progression.ts";
import { login, progressionGet, tradeHub } from "./session.ts";
import { sync } from "./sync.ts";
import { trainingDecks } from "./training.ts";
import { tradeAccept, tradeCancel, tradeDecline, tradePropose, tradesList } from "./trading.ts";

/** Every action the browser can ask for, by the name it sends. `readOnly` ones never write (see core/context.ts). */
export const actions: Record<string, ActionHandler> = {
  sync: readOnly(sync),
  login,
  progression_get: readOnly(progressionGet),
  trade_hub: tradeHub,
  buy_pack: buyPack,
  free_pack: freePack,
  skip_timer: skipTimer,
  claim_daily: claimDaily,
  open_pack: openPack,
  grade,
  recycle,
  game_start: gameStart,
  game_answer: gameAnswer,
  bet,
  achievements_get: readOnly(achievementsGet),
  claim_achievement: claimAchievement,
  quests_get: readOnly(questsGet),
  claim_quest: claimQuest,
  buy_cosmetic: buyCosmetic,
  draw_banner: drawBanner,
  equip,
  set_profile: setProfile,
  profile_get: readOnly(profileGet),
  monthly_board: readOnly(monthlyBoard),
  claim_monthly: claimMonthly,
  trade_propose: tradePropose,
  trades_list: tradesList,
  trade_cancel: tradeCancel,
  trade_decline: tradeDecline,
  trade_accept: tradeAccept,
  training_decks: readOnly(trainingDecks),
  market_browse: readOnly(marketBrowse),
  market_list: marketList,
  market_cancel: marketCancel,
  market_buy: marketBuy,
  claim_discord_bonus: claimDiscordBonus,
  claim_server_bonus: claimServerBonus,
  ...adminActions,
};
