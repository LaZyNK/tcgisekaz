import type { Db } from "../core/db.ts";
import type { PlayerStats } from "../domain/types.ts";

export const NO_STATS: PlayerStats = {
  packsOpened: 0, cardsGraded: 0, gamesWon: 0, cardsRecycled: 0, discoveries: 0, tradesCompleted: 0, sales: 0, purchases: 0,
};

export async function getStats(db: Db, playerId: string): Promise<PlayerStats> {
  const [row] = await db<PlayerStats[]>`
    select packs_opened, cards_graded, games_won, cards_recycled, discoveries, trades_completed, sales, purchases
    from player_stats where player_id = ${playerId}`;
  return row ?? NO_STATS;
}

export async function incrementStats(db: Db, playerId: string, delta: Partial<PlayerStats>): Promise<void> {
  const d = { ...NO_STATS, ...delta };
  await db`
    insert into player_stats (player_id, packs_opened, cards_graded, games_won, cards_recycled, discoveries, trades_completed, sales, purchases)
    values (${playerId}, ${d.packsOpened}, ${d.cardsGraded}, ${d.gamesWon}, ${d.cardsRecycled}, ${d.discoveries}, ${d.tradesCompleted}, ${d.sales}, ${d.purchases})
    on conflict (player_id) do update set
      packs_opened = player_stats.packs_opened + excluded.packs_opened, cards_graded = player_stats.cards_graded + excluded.cards_graded,
      games_won = player_stats.games_won + excluded.games_won, cards_recycled = player_stats.cards_recycled + excluded.cards_recycled,
      discoveries = player_stats.discoveries + excluded.discoveries, trades_completed = player_stats.trades_completed + excluded.trades_completed,
      sales = player_stats.sales + excluded.sales, purchases = player_stats.purchases + excluded.purchases`;
}
