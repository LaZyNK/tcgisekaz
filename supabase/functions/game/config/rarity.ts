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
  // Variante: an alternate version of a card, rarer than a secret (only the Chibi edition has some so far)
  VAR: { dropWeight: 0.5, recycleValue: 450, gradingCost: 500, marketPrice: 900, discoveryCoins: 400, discoveryGems: 30 },
};

// Rarities an extra "rare slot" can roll
export const RARE_SLOT_RARITIES: readonly Rarity[] = ["R", "UR", "SEC", "VAR"];
