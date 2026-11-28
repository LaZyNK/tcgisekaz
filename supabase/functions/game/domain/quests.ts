import type { QuestMetric } from "./enums.ts";

export interface Quest {
  id: string;
  label: string;
  metric: QuestMetric;
  target: number;
  coins?: number;
  gems?: number;
}

export const DAILY_QUESTS: readonly Quest[] = [
  { id: "d_packs2", label: "Ouvre 2 boosters", metric: "packs", target: 2, coins: 80, gems: 5 },
  { id: "d_packs4", label: "Ouvre 4 boosters", metric: "packs", target: 4, coins: 140, gems: 10 },
  { id: "d_grade1", label: "Gradue 1 carte", metric: "grades", target: 1, coins: 100, gems: 5 },
  { id: "d_grade2", label: "Gradue 2 cartes", metric: "grades", target: 2, coins: 160, gems: 10 },
  { id: "d_wins2", label: "Gagne 2 mini-jeux", metric: "wins", target: 2, coins: 90, gems: 5 },
  { id: "d_recycle", label: "Recycle 6 cartes", metric: "recycled", target: 6, coins: 70, gems: 3 },
  { id: "d_discover", label: "Découvre 2 nouvelles cartes", metric: "discoveries", target: 2, coins: 100, gems: 8 },
  { id: "d_daily", label: "Récupère le bonus quotidien", metric: "daily", target: 1, coins: 50, gems: 3 },
  { id: "d_deal", label: "Fais 1 échange ou 1 achat/vente au marché", metric: "deals", target: 1, coins: 120, gems: 10 },
];

export const WEEKLY_QUESTS: readonly Quest[] = [
  { id: "w_packs", label: "Ouvre 15 boosters", metric: "packs", target: 15, coins: 200, gems: 40 },
  { id: "w_grade", label: "Gradue 6 cartes", metric: "grades", target: 6, coins: 150, gems: 40 },
  { id: "w_wins", label: "Gagne 12 mini-jeux", metric: "wins", target: 12, coins: 150, gems: 30 },
  { id: "w_discover", label: "Découvre 10 nouvelles cartes", metric: "discoveries", target: 10, coins: 200, gems: 35 },
  { id: "w_deal", label: "Fais 3 échanges ou achats/ventes au marché", metric: "deals", target: 3, coins: 150, gems: 50 },
  { id: "w_daily", label: "Récupère 5 bonus quotidiens", metric: "daily", target: 5, coins: 100, gems: 35 },
];

export const QUESTS_PER_PERIOD = 3;

/** Deterministic PRNG: everyone gets the same quests for a given day / week. */
export function seededRandom(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}

export function pickQuests(pool: readonly Quest[], seed: string, count = QUESTS_PER_PERIOD): Quest[] {
  const random = seededRandom(seed);
  const shuffled = pool.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, count);
}

export const dailyQuestsFor = (day: string): Quest[] => pickQuests(DAILY_QUESTS, "d:" + day);
export const weeklyQuestsFor = (weekStart: string): Quest[] => pickQuests(WEEKLY_QUESTS, "w:" + weekStart);
