import {
  BLACK_LABEL_CHANCE, CENTERING_BUMP_CHANCE, EDGES_BUMP_CHANCE, GEM_MINT_GRADE, GRADE_TABLE,
} from "../config/grading.ts";
import { rnd } from "../utils/random.ts";
import type { NewSlab } from "./types.ts";

export function rollGrade(): number {
  let r = rnd() * GRADE_TABLE.reduce((sum, g) => sum + g.weight, 0);
  for (const { grade, weight } of GRADE_TABLE) {
    r -= weight;
    if (r < 0) return grade;
  }
  return GEM_MINT_GRADE;
}

/** Grades a card: a random grade, and subgrades that stay close to it. */
export function rollSlab(cardId: string): NewSlab {
  const grade = rollGrade();
  const isBlackLabel = grade === GEM_MINT_GRADE && rnd() < BLACK_LABEL_CHANCE;
  const bump = (chance: number) => Math.min(10, grade + (rnd() < chance ? 0.5 : 0));
  return {
    cardId, grade, isBlackLabel,
    subgrades: isBlackLabel
      ? { centering: 10, corners: 10, edges: 10, surface: 10 }
      : { centering: bump(CENTERING_BUMP_CHANCE), corners: grade, edges: bump(EDGES_BUMP_CHANCE), surface: grade },
  };
}
