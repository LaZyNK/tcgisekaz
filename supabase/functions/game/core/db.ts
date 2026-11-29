import postgres from "postgres";

/** Every query runs inside a transaction (or a savepoint of it). */
export type Db = postgres.TransactionSql;
type Pool = postgres.Sql;

const RETRYABLE = new Set(["40001", "40P01"]);   // serialization failure, deadlock

/**
 * A statement a connection has already prepared costs one round trip instead of two, which roughly halves what a
 * request waits for. Only a direct connection or a session-mode pooler (port 5432) can keep prepared statements:
 * behind a transaction-mode pooler (port 6543) they fail, so this stays off unless DB_PREPARE=true.
 */
function preparedStatements(url: string): boolean {
  if (Deno.env.get("DB_PREPARE") !== "true") return false;
  if (new URL(url).port === "6543") {
    console.warn("DB_PREPARE ignored: port 6543 is a transaction-mode pooler, which cannot keep prepared statements");
    return false;
  }
  return true;
}

export function connect(url: string): Pool {
  return postgres(url, {
    prepare: preparedStatements(url),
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
