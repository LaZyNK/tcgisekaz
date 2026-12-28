import type { Rarity } from "../domain/enums.ts";

export interface RarityRules {
  dropWeight: number;
  recycleValue: number;
  gradingCost: number;
  // Normal cards sell at a fixed price (anti-abuse); slabs are priced freely
  marketPrice: number;
  discoveryCoins: number;
  discoveryGems: number;
}

export const RARITY_RULES: Record<Rarity, RarityRules> = {
  C: { dropWeight: 55, recycleValue: 5, gradingCost: 20, marketPrice: 10, discoveryCoins: 5, discoveryGems: 0 },
  UC: { dropWeight: 28, recycleValue: 12, gradingCost: 35, marketPrice: 25, discoveryCoins: 10, discoveryGems: 0 },
  R: { dropWeight: 12, recycleValue: 35, gradingCost: 60, marketPrice: 70, discoveryCoins: 25, discoveryGems: 0 },
  UR: { dropWeight: 4, recycleValue: 90, gradingCost: 120, marketPrice: 180, discoveryCoins: 60, discoveryGems: 5 },
  SEC: { dropWeight: 1, recycleValue: 200, gradingCost: 250, marketPrice: 400, discoveryCoins: 150, discoveryGems: 15 },
};

// Weights are per card, so an edition with more cards of a rarity deals that rarity more often. The Chibi edition has 10
// secret cards (8 are duos) for 58 others, where E1-E3 have 1 for 29: they share the weight of 2, so that every classic
// booster has the same odds of a secret. Keep in step with `weights` of `EDITIONS` in cards.js.
export const EDITION_DROP_WEIGHTS: Partial<Record<string, Partial<Record<Rarity, number>>>> = {
  E5: { SEC: 2 / 10 },
};

// Chances (%) of each rarity in a banner booster. Unlike cards, the rarity is drawn first and the banner next, so the
// number of banners of a rarity does not matter. Shown on the site: keep in step with BANNER_ODDS in social.js.
export const BANNER_RARITY_WEIGHTS: Record<Rarity, number> = { C: 55, UC: 28, R: 12, UR: 4, SEC: 1 };

// Rarities an extra "rare slot" can roll
export const RARE_SLOT_RARITIES: readonly Rarity[] = ["R", "UR", "SEC"];
