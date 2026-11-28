import type { Db } from "../core/db.ts";
import { COSMETIC_SLOTS, type CosmeticSlot } from "../domain/enums.ts";
import { slabView } from "../domain/slabs.ts";
import type { CardCounts, Player } from "../domain/types.ts";
import { getClaimedBonuses } from "../repositories/bonuses.ts";
import { getCollection } from "../repositories/collection.ts";
import { getPlayerCosmetics } from "../repositories/cosmetics.ts";
import { getPlaysOn } from "../repositories/games.ts";
import { listOwned } from "../repositories/slabs.ts";
import { parisDay } from "../utils/dates.ts";

/**
 * The player's state as the browser consumes it. The shape predates the relational model, so it keeps
 * its names (`gradedCards`, `games`...) even though the data now comes from several tables.
 */
export interface GameState {
  coins: number;
  gems: number;
  packs: number;
  nextFreePackAt: number;
  collection: CardCounts;
  gradedCards: ReturnType<typeof slabView>[];
  lastDaily?: string;
  dailyStreak: number;
  discordBonus: boolean;
  serverBonus: boolean;
  games: { day: string; pixel: number; zoom: number };
  cosmetics: {
    owned: Record<string, true>;
    equipped: Record<CosmeticSlot, string | null>;
    labels: Record<string, string>;
  };
}

export async function buildState(db: Db, player: Player): Promise<GameState> {
  const day = parisDay();
  const [collection, slabs, plays, bonuses, cosmetics] = await Promise.all([
    getCollection(db, player.id), listOwned(db, player.id), getPlaysOn(db, player.id, day),
    getClaimedBonuses(db, player.id), getPlayerCosmetics(db, player.id),
  ]);
  return {
    coins: player.coins, gems: player.gems, packs: player.packs,
    nextFreePackAt: player.nextFreePackAt.getTime(),
    collection,
    gradedCards: slabs.map(slabView),
    lastDaily: player.lastDailyOn ?? undefined,
    dailyStreak: player.dailyStreak,
    discordBonus: bonuses.has("discord_login"),
    serverBonus: bonuses.has("server_join"),
    games: { day, ...plays },
    cosmetics: {
      owned: Object.fromEntries(cosmetics.owned.map((id) => [id, true as const])),
      equipped: Object.fromEntries(COSMETIC_SLOTS.map((slot) => [slot, cosmetics.equipped[slot] ?? null])) as Record<CosmeticSlot, string | null>,
      labels: cosmetics.championLabels,
    },
  };
}
