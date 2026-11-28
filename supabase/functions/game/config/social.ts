const DAY_MS = 86_400_000;

// Market
export const MARKET_TAX = 0.1;
export const MARKET_MAX_LISTINGS = 20;
export const MARKET_HANDMADE_PRICE = 1000;
export const MARKET_MAX_COPIES_PER_LISTING = 10;
export const SLAB_MIN_PRICE = 20;
export const SLAB_MAX_PRICE = 100_000;
export const MARKET_BROWSE_LIMIT = 120;

// Trades
export const TRADE_EXPIRY_MS = 7 * DAY_MS;
export const TRADE_MAX_PENDING = 10;
export const TRADE_MAX_ITEMS = 30;
export const TRADE_HISTORY_LIMIT = 20;
export const TRADE_PROFILE_SLAB_LIMIT = 300;

// Profile
export const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,24}$/;
export const USERNAME_MAX_LENGTH = 24;
export const USERNAME_COOLDOWN_MS = 7 * DAY_MS;
export const BIO_MAX_LENGTH = 200;
export const SHOWCASE_SIZE = 8;

// Monthly grading ranking: rank <= maxRank gets the reward. Rank 1 also earns a title.
export const MONTHLY_REWARDS: readonly { maxRank: number; coins: number; gems: number; champion?: boolean }[] = [
  { maxRank: 1, coins: 500, gems: 150, champion: true },
  { maxRank: 2, coins: 300, gems: 100 },
  { maxRank: 3, coins: 200, gems: 60 },
  { maxRank: 10, coins: 100, gems: 25 },
];
export const MONTHLY_BOARD_SIZE = 20;
