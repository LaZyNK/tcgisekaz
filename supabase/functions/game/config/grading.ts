export interface GradeRules {
  grade: number;
  // Relative chance to get this grade (sums to 100)
  weight: number;
  // Share of the card's grading cost paid back when recycling a duplicate slab
  recycleFactor: number;
}

export const GRADE_TABLE: readonly GradeRules[] = [
  { grade: 1, weight: 4, recycleFactor: 0.15 },
  { grade: 2, weight: 5, recycleFactor: 0.2 },
  { grade: 3, weight: 7, recycleFactor: 0.25 },
  { grade: 4, weight: 9, recycleFactor: 0.3 },
  { grade: 5, weight: 12, recycleFactor: 0.35 },
  { grade: 6, weight: 14, recycleFactor: 0.4 },
  { grade: 7, weight: 14, recycleFactor: 0.45 },
  { grade: 8, weight: 12, recycleFactor: 0.5 },
  { grade: 9, weight: 10, recycleFactor: 0.6 },
  { grade: 9.5, weight: 8, recycleFactor: 0.7 },
  { grade: 10, weight: 5, recycleFactor: 0.9 },
];
export const GRADES: readonly number[] = GRADE_TABLE.map((g) => g.grade);
export const GEM_MINT_GRADE = 10;

export const BLACK_LABEL_CHANCE = 0.3;
// Chance that a subgrade lands half a point above the overall grade
export const CENTERING_BUMP_CHANCE = 0.5;
export const EDGES_BUMP_CHANCE = 0.4;
