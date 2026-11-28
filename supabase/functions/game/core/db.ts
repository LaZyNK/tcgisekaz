import postgres from "postgres";

/** Every query runs inside a transaction (or a savepoint of it). */
export type Db = postgres.TransactionSql;
type Pool = postgres.Sql;

const RETRYABLE = new Set(["40001", "40P01"]);   // serialization failure, deadlock

export function connect(url: string): Pool {
  return postgres(url, {
    prepare: false,                      // required behind Supabase's pooler
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
    transform: { column: { from: postgres.toCamel, to: postgres.fromCamel } },
    types: {
      bigint: { to: 20, from: [20], serialize: (x: unknown) => String(x), parse: (x: string) => Number(x) },
      numeric: { to: 1700, from: [1700], serialize: (x: unknown) => String(x), parse: (x: string) => Number(x) },
      date: { to: 1082, from: [1082], serialize: (x: unknown) => String(x), parse: (x: string) => x },   // keep `YYYY-MM-DD` strings
    },
  });
}

let pool: Pool | undefined;
function getPool(): Pool {
  if (!pool) {
    const url = Deno.env.get("SUPABASE_DB_URL");
    if (!url) throw new Error("SUPABASE_DB_URL is not set");
    pool = connect(url);
  }
  return pool;
}

/**
 * Runs `work` in one transaction. A deadlock can happen when two players act on each other at the same time
 * (trade, market sale): the loser is simply replayed.
 */
export async function inTransaction<T>(work: (tx: Db) => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1;; attempt++) {
    try {
      return await getPool().begin((tx) => work(tx)) as T;
    } catch (e) {
      const code = (e as { code?: string }).code ?? "";
      if (attempt >= attempts || !RETRYABLE.has(code)) throw e;
    }
  }
}

/** Closes the pool (tests need it to let the process exit). */
export async function closeDb(): Promise<void> {
  await pool?.end();
  pool = undefined;
}
