import { assert, assertEquals, assertRejects } from "@std/assert";
import { adminActions, adminOnly } from "../actions/admin.ts";
import { COMPLETE_CARD_GEMS } from "../config/economy.ts";
import { GRADES } from "../config/grading.ts";
import type { ActionContext } from "../core/context.ts";
import { inTransaction } from "../core/db.ts";
import { GameError } from "../core/errors.ts";
import { act, dbTest, finishTests, giveCards, giveSlab, makeAdmin, newPlayer, type Response, sql, wallet } from "./support.ts";

// The admin log lines are collected here instead of flooding the test output
const logged: string[] = [];
console.info = (line: string) => { logged.push(line); };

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

// ---- Authorization ----------------------------------------------------------------------------------------------

Deno.test("adminOnly refuses anyone who is not an admin before running the handler", async () => {
  let ran = false;
  const guarded = adminOnly("admin_test", () => { ran = true; return Promise.resolve({}); });
  const as = (role: string) => ({ player: { role, id: "p" }, body: {} }) as unknown as ActionContext;
  const refused = await assertRejects(() => guarded(as("user")), GameError);
  assertEquals(refused.code, "forbidden");
  assertEquals(ran, false);
  await guarded(as("admin"));
  assertEquals(ran, true);
});

Deno.test("an admin action keeps being read-only, or not, as declared", () => {
  assertEquals(adminActions.admin_players.readOnly, true);
  assertEquals(adminActions.admin_player.readOnly, true);
  assertEquals(adminActions.admin_player_update.readOnly, undefined);
});

/** An admin, and a plain player the admin acts on. */
async function setup() {
  const admin = await newPlayer("Boss");
  await makeAdmin(admin.id);
  const target = await newPlayer("Subject");
  return { admin, target };
}
const profileOf = async (id: string) => (await sql<{ username: string; bio: string | null; isPublic: boolean; role: string }[]>`
  select username, bio, is_public, role from players where id = ${id}`)[0];

dbTest("every admin action refuses a plain player and changes nothing", async () => {
  const { target } = await setup();
  const user = await newPlayer("Intruder");
  const bodies: Record<string, Record<string, unknown>> = {
    admin_players: {}, admin_player: { playerId: target.id },
    admin_player_update: { playerId: target.id, coins: 999999, role: "admin" },
    admin_card_give: { playerId: target.id, cardId: "T001", quantity: 5 },
    admin_card_remove: { playerId: target.id, cardId: "T001", quantity: 1 },
    admin_slab_give: { playerId: target.id, cardId: "T001", grade: 10 },
    admin_slab_remove: { playerId: target.id, uid: "whatever" },
    admin_cosmetic_give: { playerId: target.id, cosmeticId: "frame:gold" },
    admin_cosmetic_remove: { playerId: target.id, cosmeticId: "frame:gold" },
  };
  assertEquals(Object.keys(bodies).sort(), Object.keys(adminActions).sort(), "a new admin action needs a case here");
  const before = { target: await wallet(target.id), user: await wallet(user.id) };
  for (const [name, body] of Object.entries(bodies)) {
    const r = await act(user, name, body);
    assertEquals([name, r.ok, r.error], [name, false, "forbidden"]);
  }
  assertEquals({ target: await wallet(target.id), user: await wallet(user.id) }, before);
  assertEquals((await sql`select 1 from player_cards where player_id = ${target.id}`).length, 0);
  assertEquals((await sql`select 1 from player_cosmetics where player_id = ${target.id}`).length, 0);
});

dbTest("an admin demoted from the dashboard is refused on their very next request", async () => {
  const { admin } = await setup();
  assert((await act(admin, "admin_players")).ok);
  await sql`update players set role = 'user' where id = ${admin.id}`;
  const r = await act(admin, "admin_players");
  assertEquals([r.ok, r.error], [false, "forbidden"]);
  assertEquals((await act(admin, "sync")).state.role, "user");
});

// ---- Reading ----------------------------------------------------------------------------------------------------

dbTest("players are listed newest first and found by username part, Discord id or id; wildcards are literal", async () => {
  const { admin } = await setup();
  // The database keeps the players of earlier runs: a tag only this run's players carry makes the searches exact
  const tag = crypto.randomUUID().slice(0, 8);
  const a = await newPlayer("F" + tag);
  const b = await newPlayer("F" + tag);
  const ids = (r: Response) => r.result.players.map((p: { id: string }) => p.id);
  const all = (await act(admin, "admin_players")).result;
  assertEquals(all.pageSize, 25);
  assert(all.total >= 4);
  assertEquals(all.players.length, Math.min(all.total, 25));

  const byName = await act(admin, "admin_players", { query: tag.toUpperCase() });   // case is ignored
  assertEquals(ids(byName), [b.id, a.id]);   // newest first
  assertEquals(byName.result.total, 2);
  assertEquals(ids(await act(admin, "admin_players", { query: tag, offset: 1 })), [a.id]);
  assertEquals(ids(await act(admin, "admin_players", { query: "d-" + a.id })), [a.id]);
  assertEquals(ids(await act(admin, "admin_players", { query: b.id })), [b.id]);

  // If % or _ were wildcards these would match this run's players
  assertEquals((await act(admin, "admin_players", { query: tag.slice(0, 4) + "%" })).result.total, 0);
  assertEquals((await act(admin, "admin_players", { query: tag.slice(0, 4) + "_" + tag.slice(5) })).result.total, 0);
});

dbTest("a player's sheet carries the account and everything they own", async () => {
  const { admin, target } = await setup();
  await giveCards(target.id, { T001: 3 });
  const uid = await giveSlab(target.id, "T004", 9);
  await sql`insert into player_cosmetics (player_id, cosmetic_id) values (${target.id}, 'frame:gold')`;
  const sheet = (await act(admin, "admin_player", { playerId: target.id })).result;
  assertEquals(sheet.player.id, target.id);
  assertEquals(sheet.player.role, "user");
  assertEquals([sheet.player.coins, sheet.player.gems, sheet.player.packs], [600, 100, 2]);
  assertEquals(sheet.collection, { T001: 3 });
  assertEquals(sheet.slabs.map((s: { uid: string }) => s.uid), [uid]);
  assertEquals(sheet.slabCount, 1);
  assertEquals(sheet.cosmetics.owned, ["frame:gold"]);
  assert(sheet.cosmetics.catalog.some((c: { id: string; price: number }) => c.id === "frame:gold" && c.price === 60));
  assertEquals(sheet.stats.packsOpened, 0);

  assertEquals((await act(admin, "admin_player", { playerId: "nope" })).error, "bad_request");
  assertEquals((await act(admin, "admin_player", { playerId: crypto.randomUUID() })).error, "not_found");
});

dbTest("read-only admin actions change nothing in the database", async () => {
  const { admin, target } = await setup();
  await giveCards(target.id, { T002: 1 });
  const tables = (await sql<{ name: string }[]>`
    select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`).map((t) => t.name);
  const checksums = async () => Object.fromEntries(await Promise.all(tables.map(async (t) =>
    [t, (await sql`select md5(coalesce(string_agg(r::text, ',' order by r::text), '')) as sum from ${sql(t)} r`)[0].sum])));
  const before = await checksums();
  for (const name of Object.keys(adminActions).filter((n) => adminActions[n].readOnly)) {
    assert((await act(admin, name, { playerId: target.id })).ok, name);
    assertEquals(await checksums(), before, `${name} changed the database`);
  }
});

// ---- Editing a player -------------------------------------------------------------------------------------------

dbTest("an admin edits a player's wallet and profile, and the role stays out of reach", async () => {
  const { admin, target } = await setup();
  const r = await act(admin, "admin_player_update", {
    playerId: target.id, coins: 1234, gems: 0, packs: 7, username: "Renamed_" + target.id.slice(0, 6), bio: "Hello", isPublic: false,
    role: "admin",   // must be ignored
  });
  assert(r.ok, r.message);
  assertEquals([r.result.player.coins, r.result.player.gems, r.result.player.packs], [1234, 0, 7]);
  assertEquals(await wallet(target.id), { coins: 1234, gems: 0, packs: 7 });
  const profile = await profileOf(target.id);
  assertEquals([profile.username, profile.bio, profile.isPublic, profile.role], ["Renamed_" + target.id.slice(0, 6), "Hello", false, "user"]);
  // The target's own request sees it
  assertEquals((await act(target, "sync")).state.coins, 1234);
});

dbTest("an admin editing their own account sees the change in the answer, and it survives the request", async () => {
  const { admin } = await setup();
  const r = await act(admin, "admin_player_update", { playerId: admin.id, coins: 4242 });
  assert(r.ok, r.message);
  assertEquals(r.state.coins, 4242);
  assertEquals((await wallet(admin.id)).coins, 4242);
  assertEquals((await act(admin, "sync")).state.coins, 4242);
});

dbTest("an edit is refused when a value or the player is wrong, and then nothing is written", async () => {
  const { admin, target } = await setup();
  const other = await newPlayer("Taken");
  const before = { wallet: await wallet(target.id), profile: await profileOf(target.id) };
  const refused = async (body: Record<string, unknown>, error: string) => {
    const r = await act(admin, "admin_player_update", { playerId: target.id, ...body });
    assertEquals([JSON.stringify(body), r.ok, r.error], [JSON.stringify(body), false, error]);
  };
  await refused({ coins: -1 }, "bad_request");
  await refused({ coins: 1.5 }, "bad_request");
  await refused({ coins: "12" }, "bad_request");
  await refused({ gems: "" }, "bad_request");
  await refused({ packs: 2_000_000_000 }, "bad_request");
  await refused({ username: "no" }, "bad_name");
  await refused({ username: "has space" }, "bad_name");
  await refused({}, "bad_request");
  await refused({ role: "admin" }, "bad_request");   // nothing editable in it
  // The username is taken (case ignored), and the coins that came with it are rolled back
  const taken = (await profileOf(other.id)).username.toUpperCase();
  await refused({ username: taken, coins: 5 }, "name_taken");
  assertEquals({ wallet: await wallet(target.id), profile: await profileOf(target.id) }, before);

  const missing = await act(admin, "admin_player_update", { playerId: crypto.randomUUID(), coins: 1 });
  assertEquals(missing.error, "not_found");
  assertEquals((await act(admin, "admin_player_update", { coins: 1 })).error, "bad_request");
});

// ---- Cards, slabs and cosmetics ---------------------------------------------------------------------------------

dbTest("an admin gives and removes copies of a card, within what the player has", async () => {
  const { admin, target } = await setup();
  const copies = async () => (await act(admin, "admin_player", { playerId: target.id })).result.collection;
  assertEquals((await act(admin, "admin_card_give", { playerId: target.id, cardId: "T003", quantity: 4 })).result.collection, { T003: 4 });
  assertEquals((await act(admin, "admin_card_remove", { playerId: target.id, cardId: "T003", quantity: 1 })).result.collection, { T003: 3 });
  const tooMany = await act(admin, "admin_card_remove", { playerId: target.id, cardId: "T003", quantity: 4 });
  assertEquals([tooMany.ok, tooMany.error], [false, "missing"]);
  assertEquals(await copies(), { T003: 3 });
  assertEquals((await act(admin, "admin_card_remove", { playerId: target.id, cardId: "T003", quantity: 3 })).result.collection, {});   // the row goes away

  for (const body of [{ cardId: "nope", quantity: 1 }, { cardId: "T003", quantity: 0 }, { cardId: "T003", quantity: -2 }, { cardId: "T003", quantity: 1001 }, { cardId: "T003" }]) {
    for (const name of ["admin_card_give", "admin_card_remove"]) {
      assertEquals((await act(admin, name, { playerId: target.id, ...body })).ok, false, `${name} ${JSON.stringify(body)}`);
    }
  }
  assertEquals(await copies(), {});
});

dbTest("an admin gives a slab of a chosen grade and takes one back, only from its owner", async () => {
  const { admin, target } = await setup();
  const given = (await act(admin, "admin_slab_give", { playerId: target.id, cardId: "T004", grade: 9.5 })).result;
  assertEquals(given.slabCount, 1);
  assertEquals(given.slabs[0].grade, 9.5);
  assertEquals(given.slabs[0].isBlackLabel, false);
  assertEquals(given.slabs[0].subgrades, { centering: 9.5, corners: 9.5, edges: 9.5, surface: 9.5 });
  const black = (await act(admin, "admin_slab_give", { playerId: target.id, cardId: "T005", grade: 10, isBlackLabel: true })).result;
  assertEquals(black.slabs.find((s: { cardId: string }) => s.cardId === "T005").isBlackLabel, true);

  for (const body of [{ grade: 9, isBlackLabel: true }, { grade: 11 }, { grade: "x" }, { cardId: "nope", grade: 5 }]) {
    assertEquals((await act(admin, "admin_slab_give", { playerId: target.id, cardId: "T001", ...body })).ok, false, JSON.stringify(body));
  }
  assertEquals((await act(admin, "sync")).ok, true);

  const mine = await giveSlab(admin.id, "T001", 8);
  const wrongOwner = await act(admin, "admin_slab_remove", { playerId: target.id, uid: mine });
  assertEquals([wrongOwner.ok, wrongOwner.error], [false, "not_found"]);

  const uid = given.slabs.find((s: { cardId: string }) => s.cardId === "T004").uid;
  const removed = (await act(admin, "admin_slab_remove", { playerId: target.id, uid })).result;
  assertEquals(removed.slabCount, 1);
  const [row] = await sql<{ ownerId: string | null; recycledAt: Date | null }[]>`select owner_id, recycled_at from slabs where uid = ${uid}`;
  assertEquals([row.ownerId, row.recycledAt !== null], [null, true]);   // kept as recycled, so history never dangles
});

dbTest("completing a card for a player pays them its diamonds at their next request, not the admin", async () => {
  const { admin, target } = await setup();
  await act(admin, "admin_card_give", { playerId: target.id, cardId: "T006", quantity: 1 });
  for (const grade of GRADES) await act(admin, "admin_slab_give", { playerId: target.id, cardId: "T006", grade });
  assertEquals((await wallet(target.id)).gems, 100);   // nothing paid yet
  assertEquals((await wallet(admin.id)).gems, 100);
  const next = await act(target, "sync");
  assertEquals(next.completeGems, COMPLETE_CARD_GEMS);
  assertEquals((await wallet(target.id)).gems, 100 + COMPLETE_CARD_GEMS);
  assertEquals((await wallet(admin.id)).gems, 100);
});

dbTest("an admin gives and takes cosmetics, which unequips a taken one", async () => {
  const { admin, target } = await setup();
  const given = (await act(admin, "admin_cosmetic_give", { playerId: target.id, cosmeticId: "frame:gold" })).result;
  assertEquals(given.cosmetics.owned, ["frame:gold"]);
  const again = await act(admin, "admin_cosmetic_give", { playerId: target.id, cosmeticId: "frame:gold" });
  assertEquals([again.ok, again.error], [false, "already"]);

  assert((await act(target, "equip", { slot: "frame", id: "frame:gold" })).ok);
  const taken = (await act(admin, "admin_cosmetic_remove", { playerId: target.id, cosmeticId: "frame:gold" })).result;
  assertEquals([taken.cosmetics.owned, taken.cosmetics.equipped], [[], {}]);
  const notOwned = await act(admin, "admin_cosmetic_remove", { playerId: target.id, cosmeticId: "frame:gold" });
  assertEquals([notOwned.ok, notOwned.error], [false, "not_owned"]);
  assertEquals((await act(admin, "admin_cosmetic_give", { playerId: target.id, cosmeticId: "frame:nope" })).error, "bad_request");
});

dbTest("admin changes are logged with who made them, reads and refused requests are not", async () => {
  const { admin, target } = await setup();
  const intruder = await newPlayer("Intruder");
  logged.length = 0;
  await act(admin, "admin_players");
  await act(admin, "admin_player", { playerId: target.id });
  await act(intruder, "admin_card_give", { playerId: target.id, cardId: "T001", quantity: 1 });
  assertEquals(logged, []);
  const body = { playerId: target.id, cardId: "T001", quantity: 1 };
  await act(admin, "admin_card_give", body);
  assertEquals(logged.map((line) => JSON.parse(line)), [{ event: "admin_action", admin: admin.id, action: "admin_card_give", body }]);
});

finishTests();
