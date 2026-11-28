import type { Db } from "../core/db.ts";

/**
 * Records the cards that just became complete (normal copy + every grade) and returns how many are new.
 * A completion is never revoked: selling a slab later does not take the reward back.
 */
export async function recordNewCompletions(db: Db, playerId: string, gradesPerCard: number): Promise<number> {
  const rows = await db`
    insert into card_completions (player_id, card_id)
    select ${playerId}, s.card_id from slabs s
    where s.owner_id = ${playerId}
    group by s.card_id
    having count(distinct s.grade) = ${gradesPerCard}
       and exists (select 1 from player_cards pc where pc.player_id = ${playerId} and pc.card_id = s.card_id)
    on conflict do nothing
    returning card_id`;
  return rows.length;
}

export async function countCompletions(db: Db, playerId: string): Promise<number> {
  const [{ n }] = await db<{ n: number }[]>`select count(*)::int as n from card_completions where player_id = ${playerId}`;
  return n;
}
