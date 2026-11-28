// The request body is untrusted: these helpers turn loose JSON values into safe primitives
export type Body = Record<string, unknown>;

export const text = (value: unknown): string => (value === undefined || value === null ? "" : String(value));

export function toInt(value: unknown, fallback = 0): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? n : fallback;
}

export const clampInt = (value: unknown, min: number, max: number, fallback = min): number =>
  Math.min(max, Math.max(min, toInt(value, fallback)));

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ids come from the browser: check the shape before Postgres rejects it with an error. */
export const isUuid = (value: string): boolean => UUID.test(value);
