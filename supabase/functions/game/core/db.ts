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
    // By default the driver stops the first transaction that meets a column type it does not know (an enum) and loads
    // the type catalog over a second connection, opened just for that. A fresh Edge Function instance then waited on
    // that connection with the player's row locked, and when it was slow nothing moved until the platform killed the
    // instance (15% of cold first requests, versus 3% on a warm one). Unknown types (our enums) arrive as text, which is
    // what the code expects; the array parameters carry explicit casts.
    fetch_types: false,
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
 * Bounds every transaction (the server sets none of these). A request that dies half-way, when its isolate is killed,
 * leaves its connection open with the player's row locked, and until the server notices, every request for that
 * player waits behind it (minutes were seen in production). The orphan now ends itself within seconds, and a request
 * stuck behind a lock gives up after `lock_timeout` with a retryable error (see `isBusy`). A legitimate request takes a
 * fraction of a second; the slowest, a Discord check, waits at most 5 s. Needs Postgres 17 for `transaction_timeout`.
 * SET LOCAL works behind any pooler.
 */
const TRANSACTION_LIMITS = `
  set local lock_timeout = '5s';
  set local idle_in_transaction_session_timeout = '10s';
  set local transaction_timeout = '15s'`;

/**
 * Tells the database a transaction comes from this function and not from the Supabase dashboard (same database role):
 * the trigger on `players.role` uses it to refuse any change of role from here. Admins are only set by hand.
 */
const TRANSACTION_CALLER = `set local tcg.caller = 'game'`;

/** True when a statement gave up waiting for a lock held by another transaction. */
export const isBusy = (e: unknown): boolean => (e as { code?: string }).code === "55P03";

/**
 * Runs `work` in one transaction. A deadlock can happen when two players act on each other at the same time
 * (trade, market sale): the loser is simply replayed.
 */
export async function inTransaction<T>(work: (tx: Db) => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1;; attempt++) {
    try {
      return await getPool().begin(async (tx) => {
        await tx.unsafe(`${TRANSACTION_LIMITS};${TRANSACTION_CALLER}`);   // awaited: a statement queued behind it was never written on the hosted runtime
        return await work(tx);
      }) as T;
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
