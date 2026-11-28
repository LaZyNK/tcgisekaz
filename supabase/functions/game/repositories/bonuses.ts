import type { Db } from "../core/db.ts";
import type { BonusKind } from "../domain/enums.ts";

export async function getClaimedBonuses(db: Db, playerId: string): Promise<Set<BonusKind>> {
  const rows = await db<{ kind: BonusKind }[]>`select kind from bonus_claims where player_id = ${playerId}`;
  return new Set(rows.map((r) => r.kind));
}

/** False when the bonus was already claimed. */
export async function claimBonus(db: Db, playerId: string, kind: BonusKind): Promise<boolean> {
  const rows = await db`insert into bonus_claims (player_id, kind) values (${playerId}, ${kind}) on conflict do nothing returning 1`;
  return rows.length > 0;
}
