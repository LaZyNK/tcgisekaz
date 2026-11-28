// Cryptographic randomness: outcomes must not be predictable from the browser
export const rnd = (): number => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
export const rint = (n: number): number => Math.floor(rnd() * n);
export const pick = <T>(items: readonly T[]): T => items[rint(items.length)];

export function shuffle<T>(items: readonly T[]): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = rint(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
