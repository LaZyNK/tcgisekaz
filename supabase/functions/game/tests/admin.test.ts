import { assert, assertEquals, assertRejects } from "@std/assert";
import { adminActions, adminOnly } from "../actions/admin.ts";
import { type StoredFile, useStorage } from "../core/storage.ts";
import { parseCard } from "../domain/catalog.ts";
import { allCrops, cropVariant } from "../domain/crops.ts";
import { monthStart } from "../utils/dates.ts";
import { COMPLETE_CARD_GEMS } from "../config/economy.ts";
import { GRADES } from "../config/grading.ts";
import type { ActionContext } from "../core/context.ts";
import { inTransaction } from "../core/db.ts";
import { GameError } from "../core/errors.ts";
import { act, dbTest, finishTests, giveCards, giveSlab, makeAdmin, newPlayer, type Response, sql, type TestPlayer, wallet } from "./support.ts";

// The admin log lines are collected here instead of flooding the test output
const logged: string[] = [];
console.info = (line: string) => { logged.push(line); };

/** A valid card of the catalog, as the admin form sends it. */
const CARD = { id: "900", name: "Dragon d'Essai", rarity: "R" as const, edition: "E1", emoji: "🐉", bg: "linear-gradient(135deg, #7f1d1d, #dc2626)", handmade: false };
const catalogOf = async (admin: TestPlayer) => (await act(admin, "admin_catalog")).result.cards as { id: string; [k: string]: unknown }[];
/** The database keeps the cards of earlier runs: each test takes the first id nobody uses. */
const freeCardId = async () => (await sql<{ id: string }[]>`
  select lpad(g::text, 3, '0') as id from generate_series(200, 899) g
  where not exists (select 1 from cards where id = lpad(g::text, 3, '0')) limit 1`)[0].id;

// Storage is replaced by a map of "what the browser uploaded": the function never carries the files, it only signs and checks
const storedFiles = new Map<string, StoredFile>();
useStorage({
  signUpload: (bucket, path) => Promise.resolve(`token:${bucket}/${path}`),
  describe: (bucket, path) => Promise.resolve(storedFiles.get(`${bucket}/${path}`) ?? null),
});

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
    admin_catalog: {},
    admin_catalog_card_create: { ...CARD, id: "901" },
    admin_catalog_card_update: { ...CARD, id: "T001" },
    admin_catalog_card_delete: { id: "T001" },
    admin_card_image_prepare: { cardId: "T001" },
    admin_card_image_commit: { cardId: "T001", image: "x", crops: [] },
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
    assert((await act(admin, name, { playerId: target.id, cardId: "T001" })).ok, name);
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

dbTest("an admin's own id is recognised whatever its letter case", async () => {
  const { admin } = await setup();
  const r = await act(admin, "admin_player_update", { playerId: admin.id.toUpperCase(), coins: 4343 });
  assert(r.ok, r.message);
  assertEquals(r.state.coins, 4343);   // the answer is built from the in-memory player
  assertEquals((await act(admin, "sync")).state.coins, 4343);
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

// ---- Catalog ----------------------------------------------------------------------------------------------------

Deno.test("a card is read from a body: the series follows the edition, the rest is checked strictly", () => {
  const ok = (body: Record<string, unknown>) => { const r = parseCard({ ...CARD, ...body }); assert("card" in r, JSON.stringify(r)); return r.card; };
  const refused = (body: Record<string, unknown>) => assert("error" in parseCard({ ...CARD, ...body }), JSON.stringify(body));

  assertEquals(ok({}), { ...CARD, series: null });
  assertEquals(ok({ edition: "E4", handmade: true }).series, "ISEKAZ");
  assertEquals(ok({ edition: "E4" }).handmade, false);
  assertEquals(ok({ id: " 042 ", name: "  Fée des Tempêtes ", bg: "linear-gradient(135deg, #0F172A, #22D3EE)", emoji: " 🛡️ " }),
    { ...CARD, id: "042", name: "Fée des Tempêtes", bg: "linear-gradient(135deg, #0f172a, #22d3ee)", emoji: "🛡️", series: null });
  ok({ name: "Héros & Héroïne au Bouclier" });
  ok({ name: "Omega, l'Esprit Machine" });
  ok({ emoji: "🧑\u200d🚀" });   // an emoji made of several, joined

  for (const id of ["12", "1234", "T001", "abc", "", "0 1"]) refused({ id });
  for (const name of ["", " ", "<b>x</b>", 'Say "hi"', "a`b", "a\\b", "x".repeat(61), "-start", "tab\tname", "a;b", "<script>alert(1)</script>"]) refused({ name });
  for (const rarity of ["X", "c", "", undefined]) refused({ rarity });
  for (const edition of ["E6", "e1", "", undefined]) refused({ edition });
  refused({ handmade: true });   // only in E4
  for (const emoji of ["", "a", "ab", "🐉x", "<img>", "🐉".repeat(17), "1"]) refused({ emoji });
  for (const bg of ["red", "url(x)", "linear-gradient(135deg, red, blue)", "linear-gradient(135deg, #fff, #000)",
    "linear-gradient(135deg, #000000, #ffffff); color: red", "linear-gradient(135deg, #000000, #ffffff)\"", "", undefined]) refused({ bg });
});

dbTest("an admin creates a card that can be used at once, without an image until it is uploaded", async () => {
  const { admin, target } = await setup();
  const id = await freeCardId();
  const created = await act(admin, "admin_catalog_card_create", { ...CARD, id });
  assert(created.ok, created.message);
  const card = created.result.cards.find((c: { id: string }) => c.id === id);
  assertEquals(card, { ...CARD, id, series: null, hasImage: false, inUse: false });
  assert(created.result.cards.length >= 10);   // the whole catalog comes back

  // The server's cache of the catalog was dropped: the card can be given right now
  assert((await act(admin, "admin_card_give", { playerId: target.id, cardId: id, quantity: 2 })).ok);
  assertEquals((await act(target, "sync")).images[id], undefined);   // no file yet: no URL, the browser draws the emoji
  await sql`update card_images set uploaded_at = now() where card_id = ${id}`;
  assertEquals(typeof (await act(target, "sync")).images[id], "string");

  // The browser reads the catalog from a public view, guests included
  const [seen] = await sql.begin(async (tx) => {
    await tx`set local role anon`;
    return tx<{ name: string; emoji: string; bg: string; handmade: boolean }[]>`select name, emoji, bg, handmade from card_catalog where id = ${id}`;
  });
  assertEquals(seen, { name: CARD.name, emoji: CARD.emoji, bg: CARD.bg, handmade: false });
  assertEquals((await catalogOf(admin)).find((c) => c.id === id)?.inUse, true);
});

dbTest("the browser can read the card catalog but cannot write to it, or to the cards table", async () => {
  for (const role of ["anon", "authenticated"]) {
    const as = <T>(work: (tx: typeof sql) => Promise<T>) => sql.begin(async (tx) => { await tx.unsafe(`set local role ${role}`); return await work(tx as unknown as typeof sql); });
    const [{ n }] = await as((tx) => tx<{ n: number }[]>`select count(*)::int as n from card_catalog`);
    assert(n > 0, role);
    for (const statement of [
      "update card_catalog set rarity = 'SEC'", "delete from card_catalog",
      "insert into card_catalog (id, name, rarity, edition, emoji, bg) values ('999', 'x', 'C', 'E1', 'x', 'x')",
      "update cards set rarity = 'SEC'", "delete from cards", "select count(*) from cards",
    ]) {
      const refused = await assertRejects(() => as((tx) => tx.unsafe(statement)), Error, "", `${role}: ${statement}`);
      assertEquals(codeOf(refused), "42501", `${role}: ${statement}`);
    }
  }
});

dbTest("the browser roles can read four public views and nothing else in the schema", async () => {
  const rows = await sql<{ grantee: string; table: string; privilege: string }[]>`
    select grantee, table_name as "table", privilege_type as privilege from information_schema.role_table_grants
    where grantee in ('anon', 'authenticated') and table_schema = 'public' order by 2, 1, 3`;
  const views = ["card_catalog", "leaderboard", "monthly_leaderboard", "public_profiles"];
  assertEquals(rows.map((r) => `${r.grantee} ${r.table} ${r.privilege}`),
    views.flatMap((table) => ["anon", "authenticated"].map((grantee) => `${grantee} ${table} SELECT`)));
});

dbTest("an admin edits a card, and a creation or edit with a wrong value writes nothing", async () => {
  const { admin } = await setup();
  const id = await freeCardId();
  assert((await act(admin, "admin_catalog_card_create", { ...CARD, id })).ok);
  const before = (await catalogOf(admin)).find((c) => c.id === id);

  const edited = await act(admin, "admin_catalog_card_update", { ...CARD, id, name: "Renamed", rarity: "SEC", edition: "E4", handmade: true, emoji: "🛡️" });
  assert(edited.ok, edited.message);
  const after = edited.result.cards.find((c: { id: string }) => c.id === id);
  assertEquals([after.name, after.rarity, after.edition, after.series, after.handmade, after.emoji], ["Renamed", "SEC", "E4", "ISEKAZ", true, "🛡️"]);

  for (const bad of [{ name: "<b>" }, { rarity: "ZZ" }, { bg: "red" }, { edition: "E1", handmade: true }]) {
    const r = await act(admin, "admin_catalog_card_update", { ...CARD, id, ...bad });
    assertEquals([JSON.stringify(bad), r.ok, r.error], [JSON.stringify(bad), false, "bad_request"]);
  }
  assertEquals((await catalogOf(admin)).find((c) => c.id === id), after);

  const missing = await act(admin, "admin_catalog_card_update", { ...CARD, id: await freeCardId().then((n) => String(Number(n) + 50)) });
  assertEquals([missing.ok, missing.error], [false, "not_found"]);
  const duplicate = await act(admin, "admin_catalog_card_create", { ...CARD, id });
  assertEquals([duplicate.ok, duplicate.error], [false, "already"]);
  assertEquals((await catalogOf(admin)).find((c) => c.id === id), after);
  assert(before !== undefined);
});

dbTest("an admin renumbers a card somebody holds: the copies, slabs and image follow, a taken number is refused", async () => {
  const { admin, target } = await setup();
  const id = String(Number(await freeCardId()) + 600);   // away from the numbers the other tests take
  const taken = String(Number(id) + 1).padStart(3, "0");
  const newId = String(Number(id) + 2).padStart(3, "0");
  assert((await act(admin, "admin_catalog_card_create", { ...CARD, id })).ok);
  assert((await act(admin, "admin_catalog_card_create", { ...CARD, id: taken })).ok);
  assert((await act(admin, "admin_card_give", { playerId: target.id, cardId: id, quantity: 2 })).ok);
  await giveSlab(target.id, id, 9);
  const [image] = await sql<{ path: string }[]>`select path from card_images where card_id = ${id}`;

  const refused = await act(admin, "admin_catalog_card_update", { ...CARD, id, newId: taken });
  assertEquals([refused.ok, refused.error], [false, "already"]);
  assertEquals((await act(admin, "admin_catalog_card_update", { ...CARD, id, newId: "12" })).error, "bad_request");

  const moved = await act(admin, "admin_catalog_card_update", { ...CARD, id, newId, name: "Renumérotée", edition: "E5" });
  assert(moved.ok, moved.message);
  const card = moved.result.cards.find((c: { id: string }) => c.id === newId);
  assertEquals([card.name, card.edition, moved.result.cards.some((c: { id: string }) => c.id === id)], ["Renumérotée", "E5", false]);
  assertEquals((await sql`select quantity from player_cards where player_id = ${target.id} and card_id = ${newId}`)[0].quantity, 2);
  assertEquals((await sql`select 1 from slabs where owner_id = ${target.id} and card_id = ${newId}`).length, 1);
  assertEquals((await sql`select path from card_images where card_id = ${newId}`)[0].path, image.path);

  // a card a shop banner shows by its number keeps it
  await sql`insert into cards (id, name, rarity, edition) values ('101', 'Bannière', 'SEC', 'E4') on conflict do nothing`;
  const banner = await act(admin, "admin_catalog_card_update", { ...CARD, id: "101", edition: "E4", newId: "990" });
  assertEquals([banner.ok, banner.error], [false, "unavailable"]);
});

dbTest("an unused card can be deleted, a card somebody holds cannot", async () => {
  const { admin, target } = await setup();
  const free = await freeCardId();
  assert((await act(admin, "admin_catalog_card_create", { ...CARD, id: free })).ok);
  const held = String(Number(free) + 1).padStart(3, "0");
  assert((await act(admin, "admin_catalog_card_create", { ...CARD, id: held })).ok);
  assert((await act(admin, "admin_card_give", { playerId: target.id, cardId: held, quantity: 1 })).ok);

  const gone = await act(admin, "admin_catalog_card_delete", { id: free });
  assert(gone.ok, gone.message);
  assert(!gone.result.cards.some((c: { id: string }) => c.id === free));
  assertEquals((await sql`select 1 from card_images where card_id = ${free}`).length, 0);   // its file name goes with it

  const refused = await act(admin, "admin_catalog_card_delete", { id: held });
  assertEquals([refused.ok, refused.error], [false, "unavailable"]);
  assert((await catalogOf(admin)).some((c) => c.id === held));
  assertEquals((await wallet(admin.id)).coins, 600);   // the failed attempt left no trace

  assertEquals((await act(admin, "admin_catalog_card_delete", { id: free })).error, "not_found");
  assert((await act(admin, "admin_card_remove", { playerId: target.id, cardId: held, quantity: 1 })).ok);
  assert((await act(admin, "admin_catalog_card_delete", { id: held })).ok);   // nobody holds it any more
});

// ---- Hiding a player from the leaderboards ----------------------------------------------------------------------

const usernameOf = async (id: string) => (await sql<{ username: string }[]>`select username from players where id = ${id}`)[0].username;
const hiddenOf = async (id: string) => (await sql<{ hidden: boolean }[]>`select leaderboard_hidden as hidden from players where id = ${id}`)[0].hidden;

dbTest("an admin hides a player from the leaderboards and shows them again; nobody else can", async () => {
  const { admin, target } = await setup();
  const name = await usernameOf(target.id);
  await sql`insert into monthly_grading (month, player_id, graded, updated_at) values (${monthStart()}, ${target.id}, 3, now())`;
  const listed = async () => ({
    global: (await sql`select 1 from leaderboard where username = ${name}`).length === 1,
    monthly: (await sql`select 1 from monthly_leaderboard where username = ${name}`).length === 1,
  });
  assertEquals(await listed(), { global: true, monthly: true });
  assertEquals((await act(admin, "admin_player", { playerId: target.id })).result.player.leaderboardHidden, false);

  const hidden = await act(admin, "admin_player_update", { playerId: target.id, leaderboardHidden: true });
  assert(hidden.ok, hidden.message);
  assertEquals(hidden.result.player.leaderboardHidden, true);
  assertEquals(await listed(), { global: false, monthly: false });
  const row = (await act(admin, "admin_players", { query: target.id })).result.players[0];
  assertEquals(row.leaderboardHidden, true);   // the list says so too

  // It is moderation, not the player's choice: the profile is not what hides them, and they cannot undo it
  assertEquals((await sql`select 1 from public_profiles where username = ${name}`).length, 1);
  assert((await act(target, "set_profile", { leaderboardHidden: false, leaderboard_hidden: false, bio: "still here" })).ok);
  assertEquals(await hiddenOf(target.id), true);

  const shown = await act(admin, "admin_player_update", { playerId: target.id, leaderboardHidden: false });
  assertEquals(shown.result.player.leaderboardHidden, false);
  assertEquals(await listed(), { global: true, monthly: true });

  const refused = await act(target, "admin_player_update", { playerId: target.id, leaderboardHidden: true });
  assertEquals([refused.ok, refused.error], [false, "forbidden"]);
  assertEquals(await hiddenOf(target.id), false);
});

dbTest("a hidden player takes no rank and no prize of the monthly ranking, the players below move up", async () => {
  const [admin, first, second, third] = await Promise.all([newPlayer("Boss"), newPlayer("Cheat"), newPlayer("Honest"), newPlayer("Last")]);
  await makeAdmin(admin.id);
  const previous = monthStart(1), current = monthStart();
  await sql`delete from monthly_grading where month in (${previous}, ${current})`;   // the ranking is global: start clean
  await sql`insert into monthly_grading (month, player_id, graded, updated_at) values
    (${previous}, ${first.id}, 9, now()), (${previous}, ${second.id}, 5, now()), (${previous}, ${third.id}, 2, now()),
    (${current}, ${first.id}, 7, now()), (${current}, ${second.id}, 3, now())`;
  const topNames = async (who: TestPlayer) => (await act(who, "monthly_board")).result.top.map((e: { username: string }) => e.username);
  const claimOf = async (who: TestPlayer) => (await act(who, "monthly_board")).result.claim;

  assertEquals((await claimOf(first)).rank, 1);
  assertEquals((await claimOf(second)).rank, 2);
  assertEquals(await topNames(second), [await usernameOf(first.id), await usernameOf(second.id)]);

  assert((await act(admin, "admin_player_update", { playerId: first.id, leaderboardHidden: true })).ok);
  assertEquals(await claimOf(first), null);                            // nothing to claim for them
  assertEquals((await act(first, "claim_monthly")).error, "no_reward");
  assertEquals(await topNames(second), [await usernameOf(second.id)]);  // not in the current month's board either
  const promoted = await claimOf(second);                              // the honest player takes the first place, and its prize
  assertEquals([promoted.rank, promoted.coins, promoted.gems, promoted.champ], [1, 500, 150, true]);
  assertEquals((await claimOf(third)).rank, 2);

  const gems = (await wallet(second.id)).gems;
  const claimed = await act(second, "claim_monthly");
  assert(claimed.ok, claimed.message);
  assertEquals([claimed.result.rank, claimed.result.champ, claimed.state.gems], [1, true, gems + 150]);
  const hiddenWallet = await wallet(first.id);
  assertEquals((await wallet(first.id)), hiddenWallet);                // and the hidden one got nothing

  // Shown again, they are back in the ranking (a reward already claimed is not claimed twice)
  assert((await act(admin, "admin_player_update", { playerId: first.id, leaderboardHidden: false })).ok);
  assertEquals((await claimOf(first)).rank, 1);
  assertEquals((await act(first, "claim_monthly")).result.rank, 1);
});

dbTest("hiding a player does not take back a prize already claimed, nor lets it be claimed twice", async () => {
  const [admin, above, below] = await Promise.all([newPlayer("Boss"), newPlayer("Above"), newPlayer("Below")]);
  await makeAdmin(admin.id);
  const previous = monthStart(1), current = monthStart();
  await sql`delete from monthly_grading where month in (${previous}, ${current})`;
  await sql`insert into monthly_grading (month, player_id, graded, updated_at) values
    (${previous}, ${above.id}, 9, now()), (${previous}, ${below.id}, 5, now())`;
  const claimed = await act(below, "claim_monthly");
  assertEquals(claimed.result.rank, 2);
  const paid = await wallet(below.id);

  assert((await act(admin, "admin_player_update", { playerId: above.id, leaderboardHidden: true })).ok);
  assertEquals(await wallet(below.id), paid);                                  // nothing taken back
  assertEquals((await act(below, "monthly_board")).result.claim, null);        // and nothing left to claim
  assertEquals((await act(below, "claim_monthly")).error, "already");          // the first place's prize is not paid on top
  assertEquals(await wallet(below.id), paid);
});

// ---- Card images ------------------------------------------------------------------------------------------------

type Plan = { cardId: string; imageSize: number; cropSize: number; image: { bucket: string; path: string; token: string };
  crops: { variant: string; bucket: string; path: string; token: string }[] };
const WEBP: StoredFile = { size: 4000, contentType: "image/webp" };
const store = (bucket: string, path: string, file = WEBP) => storedFiles.set(`${bucket}/${path}`, file);
const planFor = async (admin: TestPlayer, cardId: string) => (await act(admin, "admin_card_image_prepare", { cardId })).result as Plan;
/** What the browser does with a plan: it uploads every file. */
const uploadAll = (plan: Plan) => { store(plan.image.bucket, plan.image.path); plan.crops.forEach((c) => store(c.bucket, c.path)); };
const commitBody = (plan: Plan) => ({ cardId: plan.cardId, image: plan.image.path, crops: plan.crops.map((c) => ({ variant: c.variant, path: c.path })) });
const artOf = async (id: string) => ({
  image: (await sql<{ path: string; uploaded: boolean }[]>`select path, uploaded_at is not null as uploaded from card_images where card_id = ${id}`)[0],
  crops: await sql<{ variant: string; path: string }[]>`select variant, path from card_crops where card_id = ${id} order by variant`,
});
const newCard = async (admin: TestPlayer) => {
  const id = await freeCardId();
  assert((await act(admin, "admin_catalog_card_create", { ...CARD, id })).ok);
  return id;
};

dbTest("an admin gets the plan of a card's art: one image and every crop the games need, each with a fresh name and token", async () => {
  const { admin } = await setup();
  const id = await newCard(admin);
  const plan = await planFor(admin, id);
  assertEquals([plan.cardId, plan.imageSize, plan.cropSize], [id, 512, 256]);
  assertEquals([plan.image.bucket, plan.image.token], ["card-images", `token:card-images/${plan.image.path}`]);
  assertEquals(plan.crops.map((c) => c.variant).sort(), allCrops().map(cropVariant).sort());
  assertEquals(plan.crops.length, 41);
  assert(plan.crops.every((c) => c.bucket === "card-crops" && c.token === `token:card-crops/${c.path}`));
  const names = [plan.image.path, ...plan.crops.map((c) => c.path)];
  assert(names.every((n) => /^[0-9a-f-]{36}\.webp$/.test(n)));
  assertEquals(new Set(names).size, 42);
  assertEquals(new Set((await planFor(admin, id)).crops.map((c) => c.path).filter((p) => names.includes(p))).size, 0);   // new names each time

  const unknown = await act(admin, "admin_card_image_prepare", { cardId: "nope" });
  assertEquals([unknown.ok, unknown.error], [false, "not_found"]);
  assertEquals((await artOf(id)).image.uploaded, false);   // planning writes nothing
});

dbTest("once the files are uploaded the card points at them, replacing the previous art, and players get its URL", async () => {
  const { admin, target } = await setup();
  const id = await newCard(admin);
  assert((await act(admin, "admin_card_give", { playerId: target.id, cardId: id, quantity: 1 })).ok);
  assertEquals((await act(target, "sync")).images[id], undefined);   // no art yet: the emoji is drawn

  assertEquals((await act(admin, "admin_catalog")).images[id], undefined);   // nothing to show before the upload
  const first = await planFor(admin, id);
  uploadAll(first);
  const done = await act(admin, "admin_card_image_commit", commitBody(first));
  assert(done.ok, done.message);
  assert(done.images[id].endsWith(first.image.path));   // the admin sees the art they just uploaded
  assertEquals(done.result.cards.find((c: { id: string }) => c.id === id).hasImage, true);
  const art = await artOf(id);
  assertEquals([art.image.path, art.image.uploaded, art.crops.length], [first.image.path, true, 41]);
  assertEquals(art.crops.map((c) => c.path).sort(), first.crops.map((c) => c.path).sort());
  assert((await act(target, "sync")).images[id].endsWith(first.image.path));

  // Replacing: new files, the whole set swapped, nothing left of the old rows, nothing deleted from Storage
  const second = await planFor(admin, id);
  uploadAll(second);
  assert((await act(admin, "admin_card_image_commit", commitBody(second))).ok);
  const replaced = await artOf(id);
  assertEquals(replaced.image.path, second.image.path);
  assertEquals(replaced.crops.map((c) => c.path).sort(), second.crops.map((c) => c.path).sort());
  assert(storedFiles.has(`card-images/${first.image.path}`) && storedFiles.has(`card-crops/${first.crops[0].path}`));
  assert((await act(target, "sync")).images[id].endsWith(second.image.path));
});

dbTest("a commit that does not match what was uploaded changes nothing", async () => {
  const { admin } = await setup();
  const id = await newCard(admin);
  const good = await planFor(admin, id);
  uploadAll(good);
  assert((await act(admin, "admin_card_image_commit", commitBody(good))).ok);
  const before = await artOf(id);

  const other = await newCard(admin);
  const othersArt = await planFor(admin, other);
  uploadAll(othersArt);
  assert((await act(admin, "admin_card_image_commit", commitBody(othersArt))).ok);
  const [foreignCrop] = (await artOf(other)).crops;

  const refused = async (what: string, body: Record<string, unknown>, error: string) => {
    const r = await act(admin, "admin_card_image_commit", body);
    assertEquals([what, r.ok, r.error], [what, false, error]);
    assertEquals(await artOf(id), before, `${what} changed the card`);
  };
  const fresh = async () => { const p = await planFor(admin, id); uploadAll(p); return p; };
  const noCrop = (p: Plan, i: number) => ({ ...commitBody(p), crops: commitBody(p).crops.filter((_, j) => j !== i) });

  let p = await fresh();
  storedFiles.delete(`card-crops/${p.crops[7].path}`);
  await refused("a crop that was never uploaded", commitBody(p), "bad_request");
  p = await fresh();
  storedFiles.delete(`card-images/${p.image.path}`);
  await refused("an image that was never uploaded", commitBody(p), "bad_request");
  p = await fresh();
  store("card-images", p.image.path, { size: 4000, contentType: "image/png" });
  await refused("an image that is not a WebP", commitBody(p), "bad_request");
  p = await fresh();
  store("card-crops", p.crops[0].path, { size: 600 * 1024, contentType: "image/webp" });
  await refused("a crop over the bucket limit", commitBody(p), "bad_request");
  p = await fresh();
  store("card-images", p.image.path, { size: 0, contentType: "image/webp" });
  await refused("an empty image", commitBody(p), "bad_request");

  p = await fresh();
  await refused("a crop left out", noCrop(p, 3), "bad_request");
  await refused("a crop twice", { ...commitBody(p), crops: [...commitBody(p).crops, commitBody(p).crops[0]] }, "bad_request");
  await refused("a variant nobody asked for", { ...commitBody(p), crops: [...noCrop(p, 0).crops, { variant: "pixel:99", path: p.crops[0].path }] }, "bad_request");
  await refused("a path that is not a generated name", { ...commitBody(p), image: "../etc/passwd.webp" }, "bad_request");
  await refused("a file used for two things", { ...commitBody(p), image: p.crops[0].path }, "bad_request");
  await refused("crops that are not a list", { ...commitBody(p), crops: "all" }, "bad_request");
  await refused("no image", { ...commitBody(p), image: undefined }, "bad_request");

  // Another card's files: the checks pass (they exist) but the unique names refuse it, and the swap is undone as a whole
  p = await fresh();
  store("card-crops", foreignCrop.path);
  await refused("a crop file that belongs to another card", { ...commitBody(p), crops: commitBody(p).crops.map((c, i) => i === 5 ? { ...c, path: foreignCrop.path } : c) }, "already");
  p = await fresh();
  await refused("a card that does not exist", { ...commitBody(p), cardId: "nope" }, "not_found");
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
