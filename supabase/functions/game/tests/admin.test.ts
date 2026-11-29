import { assert, assertEquals, assertRejects } from "@std/assert";
import { inTransaction } from "../core/db.ts";
import { act, dbTest, finishTests, makeAdmin, newPlayer, sql } from "./support.ts";

const roleOf = async (id: string) => (await sql<{ role: string }[]>`select role from players where id = ${id}`)[0].role;
const codeOf = (e: unknown) => (e as { code?: string }).code;

dbTest("a new player is a user, and the browser is told its role", async () => {
  const p = await newPlayer("Plain");
  assertEquals(await roleOf(p.id), "user");
  assertEquals((await act(p, "sync")).state.role, "user");
  await makeAdmin(p.id);
  assertEquals((await act(p, "sync")).state.role, "admin");   // read from the database at every request
});

dbTest("the function can never change a role, the dashboard (a connection without its marker) can", async () => {
  const p = await newPlayer("Guarded");
  const promotion = await assertRejects(() => inTransaction((tx) => tx`update players set role = 'admin' where id = ${p.id}`));
  assertEquals(codeOf(promotion), "42501");
  assertEquals(await roleOf(p.id), "user");

  // Nor can it create an admin
  const id = crypto.randomUUID();
  await sql`insert into auth.users (id, raw_user_meta_data) values (${id}, '{}'::jsonb)`;
  const creation = await assertRejects(() => inTransaction((tx) =>
    tx`insert into players (id, username, next_free_pack_at, role) values (${id}, ${"Admin" + id.slice(0, 8)}, now(), 'admin')`));
  assertEquals(codeOf(creation), "42501");

  await makeAdmin(p.id);
  assertEquals(await roleOf(p.id), "admin");
  // Demoting is a role change like another one: dashboard only
  await assertRejects(() => inTransaction((tx) => tx`update players set role = 'user' where id = ${p.id}`));
  assertEquals(await roleOf(p.id), "admin");
  await sql`update players set role = 'user' where id = ${p.id}`;
  assertEquals(await roleOf(p.id), "user");
});

dbTest("a request body cannot promote a player", async () => {
  const p = await newPlayer("Climber");
  const r = await act(p, "set_profile", { role: "admin", bio: "hello" });
  assert(r.ok);
  assertEquals(await roleOf(p.id), "user");
});

finishTests();
