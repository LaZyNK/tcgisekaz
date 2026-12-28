// Cryptographic randomness: outcomes must not be predictable from the browser
export const rnd = (): number => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
export const rint = (n: number): number => Math.floor(rnd() * n);
export const pick = <T>(items: readonly T[]): T => items[rint(items.length)];

/** Draws one item, each as likely as its weight. `items` must not be empty. */
export function pickWeighted<T>(items: readonly T[], weightOf: (item: T) => number): T {
  let r = rnd() * items.reduce((sum, item) => sum + weightOf(item), 0);
  for (const item of items) {
    const weight = weightOf(item);
    if (r < weight) return item;
    r -= weight;
  }
  return items[items.length - 1];
}

export function shuffle<T>(items: readonly T[]): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = rint(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
