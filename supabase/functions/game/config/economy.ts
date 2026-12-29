export const STARTING_COINS = 600;
export const STARTING_GEMS = 100;
export const STARTING_PACKS = 2;

export const FREE_PACK_INTERVAL_MS = 30 * 60 * 1000;
export const PACK_COST_COINS = 150;
export const SKIP_TIMER_COST_GEMS = 25;
export const BANNER_DRAW_COST_COINS = 150;

export const DAILY_BASE_COINS = 100;
export const DAILY_STREAK_STEP_COINS = 25;
export const DAILY_STREAK_MAX_STEPS = 6;
export const DAILY_GEMS = 10;

// Paid once, the first time a card has its normal copy and all 11 grades
export const COMPLETE_CARD_GEMS = 25;

export const DISCORD_GUILD_ID = "984180525407273030";
/** The channel of that server where the bot posts the patch notes. */
export const DISCORD_PATCH_NOTE_CHANNEL_ID = "1587292399959285931";
/** Discord refuses longer messages. */
export const DISCORD_MESSAGE_MAX_LENGTH = 2000;
export const DISCORD_LOGIN_BONUS = { coins: 300, gems: 50 };
export const SERVER_JOIN_BONUS = { coins: 400, gems: 100 };

// A guest's local progress is imported once at account creation, capped to stay fair
export const GUEST_IMPORT_LIMITS = { coins: 3000, gems: 300, packs: 20, copiesPerCard: 30, totalCopies: 400, slabs: 120 };
