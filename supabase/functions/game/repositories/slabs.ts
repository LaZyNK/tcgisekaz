import type { Db } from "../core/db.ts";
import type { NewSlab, Slab } from "../domain/types.ts";
import { newSlabUid } from "../domain/slabs.ts";

type SlabRow = {
  id: string; uid: string; cardId: string; grade: number; blackLabel: boolean;
  centering: number; corners: number; edges: number; surface: number; quality: number;
};
export const toSlab = (r: SlabRow): Slab => ({
  id: r.id, uid: r.uid, cardId: r.cardId, grade: r.grade, isBlackLabel: r.blackLabel, quality: r.quality,
  subgrades: { centering: r.centering, corners: r.corners, edges: r.edges, surface: r.surface },
});
const SELECT = `id, uid, card_id, grade, black_label, centering, corners, edges, surface, quality`;

// A page is about 6 kB. On the hosted runtime the request of an account whose slab list was one 25 kB result stalled
// right after receiving it, every time, with the player's row locked; no result is that large now.
const SLAB_PAGE = 50;

/** The player's slabs, most recently acquired first, read one small page at a time. */
export async function listOwned(db: Db, playerId: string, limit = 100_000): Promise<Slab[]> {
  const slabs: Slab[] = [];
  let after: { at: string; id: string } | null = null;
  while (slabs.length < limit) {
    const size = Math.min(SLAB_PAGE, limit - slabs.length);
    // Keyset paging; the timestamp travels as text because a JS Date would cut its microseconds
    const rows: (SlabRow & { at: string })[] = await db<(SlabRow & { at: string })[]>`
      select ${db.unsafe(SELECT)}, acquired_at::text as at from slabs
      where owner_id = ${playerId}
        ${after ? db`and (acquired_at < ${after.at}::timestamptz or (acquired_at = ${after.at}::timestamptz and id > ${after.id}::uuid))` : db``}
      order by acquired_at desc, id limit ${size}`;
    slabs.push(...rows.map(toSlab));
    if (rows.length < size) break;
    after = { at: rows[rows.length - 1].at, id: rows[rows.length - 1].id };
  }
  return slabs;
}

export async function findOwnedByUids(db: Db, playerId: string, uids: string[]): Promise<Slab[]> {
  if (!uids.length) return [];
  const rows = await db<SlabRow[]>`
    select ${db.unsafe(SELECT)} from slabs where owner_id = ${playerId} and uid = any(${uids}::text[])`;
  return rows.map(toSlab);
}

export async function findByIds(db: Db, ids: string[]): Promise<Slab[]> {
  if (!ids.length) return [];
  const rows = await db<SlabRow[]>`select ${db.unsafe(SELECT)} from slabs where id = any(${ids}::uuid[])`;
  return rows.map(toSlab);
}

export async function countOwned(db: Db, playerId: string, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  const [{ n }] = await db<{ n: number }[]>`
    select count(*)::int as n from slabs where owner_id = ${playerId} and id = any(${ids}::uuid[])`;
  return n;
}

export async function gradesOfCard(db: Db, playerId: string, cardId: string): Promise<Set<number>> {
  const rows = await db<{ grade: number }[]>`select distinct grade from slabs where owner_id = ${playerId} and card_id = ${cardId}`;
  return new Set(rows.map((r) => r.grade));
}

export async function summarize(db: Db, playerId: string): Promise<{ hasGemMint: boolean; hasBlackLabel: boolean }> {
  const [row] = await db<{ gemMint: boolean | null; blackLabel: boolean | null }[]>`
    select bool_or(grade = 10) as gem_mint, bool_or(black_label) as black_label from slabs where owner_id = ${playerId}`;
  return { hasGemMint: !!row.gemMint, hasBlackLabel: !!row.blackLabel };
}

/**
 * Creates slabs with fresh certificate numbers, all in one statement (a guest imports up to 120 of them: one statement
 * each meant a round trip each). A slab whose certificate number collides draws another one in the next attempt.
 * Slabs given later are acquired later, as if they had been created one after the other.
 */
export async function createSlabs(db: Db, ownerId: string, slabs: NewSlab[], newUid: () => string = newSlabUid): Promise<Slab[]> {
  const created = new Map<number, Slab>();
  let pending = slabs.map((_, position) => position);
  for (let attempt = 0; attempt < 10 && pending.length; attempt++) {
    // Each number is sent once per attempt: a slab that drew a number already used in this batch waits for the next
    // one, so a returned row can always be traced back to the slab it was created for
    const sent = new Map<string, number>();   // number -> position of the slab it is for
    for (const position of pending) {
      const uid = newUid();
      if (!sent.has(uid)) sent.set(uid, position);
    }
    const uids = [...sent.keys()];
    const positions = [...sent.values()];
    const batch = positions.map((position) => slabs[position]);
    const rows = await db<SlabRow[]>`
      insert into slabs (uid, card_id, owner_id, grade, black_label, centering, corners, edges, surface, acquired_at)
      select t.uid, t.card_id, ${ownerId}, t.grade, t.black_label, t.centering, t.corners, t.edges, t.surface,
        clock_timestamp() - ((${slabs.length}::int - t.position) * interval '1 millisecond')
      from unnest(
        ${uids}::text[], ${batch.map((s) => s.cardId)}::text[], ${batch.map((s) => s.grade)}::numeric[],
        ${batch.map((s) => s.isBlackLabel)}::boolean[], ${batch.map((s) => s.subgrades.centering)}::numeric[],
        ${batch.map((s) => s.subgrades.corners)}::numeric[], ${batch.map((s) => s.subgrades.edges)}::numeric[],
        ${batch.map((s) => s.subgrades.surface)}::numeric[], ${positions.map((position) => position + 1)}::int[]
      ) as t(uid, card_id, grade, black_label, centering, corners, edges, surface, position)
      on conflict (uid) do nothing
      returning ${db.unsafe(SELECT)}`;
    for (const row of rows) created.set(sent.get(row.uid)!, toSlab(row));
    pending = pending.filter((position) => !created.has(position));
  }
  return slabs.flatMap((_, position) => created.get(position) ?? []);
}

/** Moves slabs between an owner and escrow (null). Returns false when one of them is not held by `from`. */
export async function transfer(db: Db, ids: string[], from: string | null, to: string | null): Promise<boolean> {
  if (!ids.length) return true;
  const rows = await db`
    update slabs set owner_id = ${to}, acquired_at = clock_timestamp()
    where id = any(${ids}::uuid[]) and owner_id is not distinct from ${from} and recycled_at is null
    returning id`;
  return rows.length === ids.length;
}

/** Recycled slabs stay in the table (no owner) so listings and trades that mention them keep working. */
export async function retire(db: Db, ids: string[]): Promise<void> {
  if (!ids.length) return;
  await db`update slabs set owner_id = null, recycled_at = now() where id = any(${ids}::uuid[])`;
}
