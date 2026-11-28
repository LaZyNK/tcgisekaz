export const GAME_DAILY_PLAYS = 3;
export const GEM_DROP_CHANCE = 0.25;

export const BET_OPTIONS: readonly number[] = [10, 25, 50, 100, 250];
export const BET_MULTIPLIER = 2.7;
export const BET_SLOTS = 3;

// Pixel mode: fewer cells = harder = better reward. Zoom mode: smaller crop = harder.
export const PIXEL_LEVELS: readonly { cells: number; reward: number }[] = [
  { cells: 6, reward: 30 }, { cells: 8, reward: 25 }, { cells: 10, reward: 22 }, { cells: 12, reward: 20 }, { cells: 16, reward: 15 },
];
export const ZOOM_LEVELS: readonly { fraction: number; reward: number }[] = [
  { fraction: 0.18, reward: 30 }, { fraction: 0.22, reward: 25 }, { fraction: 0.28, reward: 20 }, { fraction: 0.34, reward: 15 },
];
// The crops are rendered ahead of time, one per combination: the zoom window can only sit at these positions
// (0 = top / left edge, 1 = bottom / right edge), which keeps the number of pictures per card small.
export const ZOOM_POSITIONS: readonly number[] = [0, 0.5, 1];
export const ZOOM_CROP_PIXELS = 256;
export const ROUND_OPTIONS = 4;
