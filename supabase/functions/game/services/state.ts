import type { Db } from "../core/db.ts";
import { COSMETIC_SLOTS, type CosmeticSlot, type PlayerRole } from "../domain/enums.ts";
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
  /** Only decides whether the browser shows the admin section: every admin action checks the role again. */
  role: PlayerRole;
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

/**
 * What the state is made of besides the player's own row. It only needs the player id, so the pipeline can send these
 * queries in the same batch as other statements (see `composeState` for the rest).
 */
export async function loadStateParts(db: Db, playerId: string, mark: (stage: string) => void = () => {}) {
  const day = parisDay();
  // One at a time, on purpose: on the hosted runtime a statement sent while the previous one's result (the slabs, tens
  // of kB) was still arriving was never written, and the transaction sat there holding the player's row lock
  mark("state: collection");
  const collection = await getCollection(db, playerId);
  mark("state: slabs");
  const slabs = await listOwned(db, playerId);
  mark("state: plays");
  const plays = await getPlaysOn(db, playerId, day);
  mark("state: bonuses");
  const bonuses = await getClaimedBonuses(db, playerId);
  mark("state: cosmetics");
  const cosmetics = await getPlayerCosmetics(db, playerId);
  return { day, collection, slabs, plays, bonuses, cosmetics };
}

export type StateParts = Awaited<ReturnType<typeof loadStateParts>>;

/** Assembled last, once the player's wallet is final. */
export function composeState(player: Player, { day, collection, slabs, plays, bonuses, cosmetics }: StateParts): GameState {
  return {
    role: player.role,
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
