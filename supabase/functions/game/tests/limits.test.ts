import { assert, assertEquals } from "@std/assert";
import { connect, inTransaction, isBusy } from "../core/db.ts";
import { act, dbTest, finishTests, newPlayer, sql } from "./support.ts";

dbTest("every transaction is bounded: lock wait, idle time and total duration", async () => {
  const settings = await inTransaction(async (tx) => (await tx`
    select current_setting('lock_timeout') as lock, current_setting('idle_in_transaction_session_timeout') as idle,
           current_setting('transaction_timeout') as total`)[0]);
  assertEquals({ ...settings }, { lock: "5s", idle: "10s", total: "15s" });
  // SET LOCAL: the next transaction on the same connection is not affected
  assertEquals((await sql`select current_setting('lock_timeout') as lock`)[0].lock, "0");
});

dbTest("a request stuck behind a lock held by an orphaned transaction gives up quickly and works again once it is gone", async () => {
  const p = await newPlayer("Blocked");
  let release!: () => void;
  const held = sql.begin(async (tx) => {
    await tx`select id from players where id = ${p.id} for update`;
    await new Promise<void>((resolve) => (release = resolve));   // a transaction nobody finishes, until we say so
  });
  await new Promise((r) => setTimeout(r, 300));

  const started = performance.now();
  const error = await act(p, "sync").then(() => null, (e) => e);
  const waited = performance.now() - started;
  assert(isBusy(error), String(error));
  assert(waited > 4_000 && waited < 8_000, `gave up after ${waited} ms`);

  release();
  await held;
  assert((await act(p, "sync")).ok);
});

Deno.test("the driver never opens a second connection to load column types (it left the first transaction waiting on it)", () => {
  assertEquals(connect("postgres://u:p@localhost:5432/db").options.fetch_types, false);
});

dbTest("enum columns still come back as plain text without the type catalog", async () => {
  const [row] = await sql`select 'pixel'::game_mode as mode, 'C'::card_rarity as rarity, array['a', 'b']::text[] as letters`;
  assertEquals([row.mode, row.rarity, row.letters], ["pixel", "C", ["a", "b"]]);
});

Deno.test("prepared statements are off by default, on with DB_PREPARE, and refused on the transaction-mode pooler port", () => {
  const was = Deno.env.get("DB_PREPARE");
  const prepare = (url: string) => connect(url).options.prepare;
  try {
    Deno.env.delete("DB_PREPARE");
    assertEquals(prepare("postgres://u:p@h:5432/db"), false);
    Deno.env.set("DB_PREPARE", "true");
    assertEquals([prepare("postgres://u:p@h:5432/db"), prepare("postgres://u:p@h:6543/db")], [true, false]);
  } finally {
    was === undefined ? Deno.env.delete("DB_PREPARE") : Deno.env.set("DB_PREPARE", was);
  }
});

finishTests();
