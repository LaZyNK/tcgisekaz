import { assert, assertEquals } from "@std/assert";
import { inTransaction, isBusy } from "../core/db.ts";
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

finishTests();
