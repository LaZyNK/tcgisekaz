import { GUEST_IMPORT_LIMITS, STARTING_COINS, STARTING_GEMS, STARTING_PACKS } from "../config/economy.ts";
import { GRADES } from "../config/grading.ts";
import { isRecord } from "../utils/validation.ts";
import type { CardCatalog, CardCounts, NewSlab } from "./types.ts";

export interface StartingInventory {
  coins: number;
  gems: number;
  packs: number;
  collection: CardCounts;
  slabs: NewSlab[];
}

export const freshInventory = (): StartingInventory => ({
  coins: STARTING_COINS, gems: STARTING_GEMS, packs: STARTING_PACKS, collection: {}, slabs: [],
});

/** Turns the progress a guest played offline into a capped starting inventory. Never trusts the input. */
export function sanitizeGuestImport(raw: unknown, cards: CardCatalog): StartingInventory {
  const start = freshInventory();
  if (!isRecord(raw)) return start;
  const L = GUEST_IMPORT_LIMITS;
  const cap = (v: unknown, max: number, fallback: number) =>
    Number.isFinite(Number(v)) ? Math.max(0, Math.min(max, Math.floor(Number(v)))) : fallback;

  start.coins = cap(raw.coins, L.coins, start.coins);
  start.gems = cap(raw.gems, L.gems, start.gems);
  start.packs = cap(raw.packs, L.packs, start.packs);

  if (isRecord(raw.collection)) {
    let total = 0;
    for (const [id, qty] of Object.entries(raw.collection)) {
      if (!cards.byId.has(id) || total >= L.totalCopies) continue;
      const copies = Math.min(cap(qty, L.copiesPerCard, 0), L.totalCopies - total);
      if (copies > 0) {
        start.collection[id] = copies;
        total += copies;
      }
    }
  }

  if (Array.isArray(raw.gradedCards)) {
    for (const entry of raw.gradedCards.slice(0, L.slabs)) {
      if (!isRecord(entry) || !cards.byId.has(String(entry.cardId)) || !GRADES.includes(Number(entry.grade))) continue;
      const grade = Number(entry.grade);
      const sub = isRecord(entry.subgrades) ? entry.subgrades : {};
      const subgrade = (v: unknown) => (Number.isFinite(Number(v)) ? Math.min(10, Math.max(1, Number(v))) : grade);
      start.slabs.push({
        cardId: String(entry.cardId), grade, isBlackLabel: !!entry.isBlackLabel && grade === 10,
        subgrades: { centering: subgrade(sub.centering), corners: subgrade(sub.corners), edges: subgrade(sub.edges), surface: subgrade(sub.surface) },
      });
    }
  }
  return start;
}
