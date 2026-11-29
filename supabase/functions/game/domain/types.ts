import type { PlayerRole, Rarity } from "./enums.ts";

export interface Card {
  id: string;
  name: string;
  rarity: Rarity;
  edition: string;
  series: string | null;
  handmade: boolean;
}

export interface CardCatalog {
  list: Card[];
  byId: Map<string, Card>;
}

/** Quantity owned (or moved) per card id. */
export type CardCounts = Record<string, number>;

export interface Subgrades {
  centering: number;
  corners: number;
  edges: number;
  surface: number;
}

/** A graded card. `uid` is the public certificate number, `id` the internal key. */
export interface Slab {
  id: string;
  uid: string;
  cardId: string;
  grade: number;
  isBlackLabel: boolean;
  subgrades: Subgrades;
  quality: number;
}
export type NewSlab = Omit<Slab, "id" | "uid" | "quality">;

/** What changes hands in a trade or a sale: normal cards and slabs (by internal id). */
export interface Holdings {
  cards: CardCounts;
  slabIds: string[];
}

/** `title` is a cosmetic id. */
export interface Reward {
  coins?: number;
  gems?: number;
  title?: string;
}

export interface Player {
  id: string;
  role: PlayerRole;
  discordId: string | null;
  username: string;
  avatarUrl: string | null;
  bio: string | null;
  isPublic: boolean;
  /** Set by an admin: out of every leaderboard and of their prizes. */
  leaderboardHidden: boolean;
  usernameChangedAt: Date | null;
  coins: number;
  gems: number;
  packs: number;
  nextFreePackAt: Date;
  lastDailyOn: string | null;
  dailyStreak: number;
}

export interface PlayerStats {
  packsOpened: number;
  cardsGraded: number;
  gamesWon: number;
  cardsRecycled: number;
  discoveries: number;
  tradesCompleted: number;
  sales: number;
  purchases: number;
}
