import { rint } from "../utils/random.ts";
import { GRADE_TABLE } from "../config/grading.ts";
import { RARITY_RULES } from "../config/rarity.ts";
import type { Card, Slab } from "./types.ts";

/** Coins paid when a duplicate slab is recycled. */
export function slabRecycleValue(slab: Slab, card: Card | undefined): number {
  if (!card) return 0;
  const factor = GRADE_TABLE.find((g) => g.grade === slab.grade)?.recycleFactor ?? 0.2;
  return Math.max(1, Math.round(RARITY_RULES[card.rarity].gradingCost * factor));
}

/** Duplicates are every slab but the best one of each card + grade combination. */
export function duplicateSlabs(slabs: readonly Slab[]): Slab[] {
  const groups = new Map<string, Slab[]>();
  for (const slab of slabs) {
    const key = `${slab.cardId}|${slab.grade}`;
    groups.set(key, [...(groups.get(key) ?? []), slab]);
  }
  const duplicates: Slab[] = [];
  for (const group of groups.values()) {
    group.sort((a, b) => b.quality - a.quality);
    duplicates.push(...group.slice(1));
  }
  return duplicates;
}

/** Shape sent to the browser. */
export const slabView = (s: Slab) => ({
  uid: s.uid, cardId: s.cardId, grade: s.grade, isBlackLabel: s.isBlackLabel, subgrades: s.subgrades,
});

const UID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";   // no 0/O/1/I: easy to read out loud
export const newSlabUid = (): string => "SLAB-" + Array.from({ length: 6 }, () => UID_ALPHABET[rint(UID_ALPHABET.length)]).join("");
