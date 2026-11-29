import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { adminActions } from "../actions/admin.ts";
import { actions } from "../actions/index.ts";
import { GRADES } from "../config/grading.ts";
import { createSlabs } from "../repositories/slabs.ts";
import { parisDay } from "../utils/dates.ts";
import { act, CARD_IDS, dbTest, finishTests, giveCards, giveSlab, newPlayer, seedCrops, setWallet, sql, wallet } from "./support.ts";

dbTest("sync creates the player with the starting inventory, then loads it", async () => {
  const p = await newPlayer("Sync");
  const again = await act(p, "sync");
  assert(again.ok);
  assertEquals(again.created, false);
  assertEquals([again.state.coins, again.state.gems, again.state.packs], [600, 100, 2]);
  assertEquals(again.result.pendingTrades, 0);
  assert(again.state.nextFreePackAt > Date.now());
});

dbTest("a request that changes nothing does not rewrite the player row", async () => {
  const p = await newPlayer("Idle");
  // xmin changes every time the row is rewritten
  const version = async () => (await sql<{ v: string }[]>`select xmin::text as v from players where id = ${p.id}`)[0].v;
  const before = await version();
  await act(p, "sync");
  await act(p, "quests_get");
  assertEquals(await version(), before);

  assertEquals((await act(p, "buy_pack")).state.packs, 3);
  assertNotEquals(await version(), before);
  assertEquals((await wallet(p.id)).packs, 3);
});

dbTest("a changed Discord identity is picked up, a missing one never erases the stored one", async () => {
  const p = await newPlayer("Identity");
  const stored = async () => (await sql<{ discordId: string | null; avatarUrl: string | null }[]>`
    select discord_id, avatar_url from players where id = ${p.id}`)[0];
  const as = (identity: { discordId?: string | null; avatarUrl?: string | null }) => ({ ...p.user, ...identity });

  await act(as({ avatarUrl: "https://cdn.example/a.png" }), "sync");
  assertEquals(await stored(), { discordId: p.user.discordId, avatarUrl: "https://cdn.example/a.png" });

  await act(as({ discordId: null, avatarUrl: null }), "sync");
  assertEquals(await stored(), { discordId: p.user.discordId, avatarUrl: "https://cdn.example/a.png" });

  await act(as({ discordId: "d-renamed", avatarUrl: "https://cdn.example/b.png" }), "sync");
  assertEquals(await stored(), { discordId: "d-renamed", avatarUrl: "https://cdn.example/b.png" });
});

dbTest("a guest's progress is imported once, and capped", async () => {
  const id = crypto.randomUUID();
  await sql`insert into auth.users (id) values (${id})`;
  const user = { id, discordId: null, displayName: "ab", avatarUrl: null };
  const guest = {
    coins: 999999, gems: 5, packs: 3, collection: { T001: 500, T002: 2, NOPE: 4 },
    gradedCards: [{ cardId: "T003", grade: 8.5, subgrades: {} }, { cardId: "T004", grade: 9.5, isBlackLabel: true, subgrades: { centering: 99, corners: 7 } }],
  };
  const first = await act(user, "sync", { guest });
  assert(first.ok && first.created && first.imported);
  assertEquals(first.state.coins, 3000);
  assertEquals(first.state.collection, { T001: 30, T002: 2 });
  assertEquals(first.state.gradedCards.length, 1);   // 8.5 is not a grade
  assertEquals(first.state.gradedCards[0].isBlackLabel, false);   // black label needs a 10
  assertEquals(first.state.gradedCards[0].subgrades.centering, 10);
  assertEquals(first.state.gradedCards[0].subgrades.surface, 9.5);
  assert(/^Joueur[0-9a-f]{4}$/.test((await sql`select username from players where id = ${id}`)[0].username));

  const second = await act(user, "sync", { guest });
  assertEquals([second.created, second.imported, second.state.coins], [false, false, 3000]);
});

dbTest("usernames stay unique when two Discord names collide", async () => {
  const a = await newPlayer("Same");
  const id = crypto.randomUUID();
  await sql`insert into auth.users (id) values (${id})`;
  const [{ username }] = await sql<{ username: string }[]>`select username from players where id = ${a.id}`;
  await act({ id, discordId: null, displayName: username, avatarUrl: null }, "sync");
  const [{ username: other }] = await sql<{ username: string }[]>`select username from players where id = ${id}`;
  assertNotEquals(other.toLowerCase(), username.toLowerCase());
  assert(other.startsWith(username.slice(0, 20)));
});

dbTest("a booster is consumed, cards and discovery bonuses are granted", async () => {
  const p = await newPlayer("Pack");
  const before = await wallet(p.id);
  const r = await act(p, "open_pack", { edition: "E1", count: 1 });
  assert(r.ok, r.message);
  assertEquals(r.result.cards.length, 5);
  assertEquals(r.state.packs, before.packs - 1);
  assertEquals(Object.values(r.state.collection).reduce((n: number, q) => n + (q as number), 0), 5);
  assertEquals(r.state.coins, before.coins + r.result.discovery);
  assertEquals(r.result.bonuses.length, Object.keys(r.state.collection).length);   // every card is new
  const [stats] = await sql`select packs_opened, discoveries from player_stats where player_id = ${p.id}`;
  assertEquals([stats.packsOpened, stats.discoveries], [1, r.result.bonuses.length]);

  // A second opening only pays discovery bonuses for the cards that are new
  const again = await act(p, "open_pack", { edition: "E1", count: 1 });
  assertEquals(again.result.bonuses.length, Object.keys(again.state.collection).length - Object.keys(r.state.collection).length);
});

dbTest("autoBuy pays for missing boosters, Isekaz boosters cost gems", async () => {
  const p = await newPlayer("AutoBuy");
  await setWallet(p.id, { coins: 1000, packs: 1, gems: 120 });
  const r = await act(p, "open_pack", { edition: "E1", count: 3, autoBuy: true });
  assert(r.ok, r.message);
  assertEquals([r.result.bought, r.state.packs], [2, 0]);
  assertEquals(r.state.coins, 1000 - 2 * 150 + r.result.discovery);

  const iso = await act(p, "open_pack", { edition: "E4", count: 2 });
  assert(iso.ok, iso.message);
  assertEquals(iso.result.cards.length, 20);
  assertEquals(iso.state.gems, r.state.gems - 100 + iso.result.discoveryGems);

  const poor = await act(p, "open_pack", { edition: "E4", count: 5 });
  assertEquals(poor.error, "no_gems");
});

dbTest("a failed action changes nothing and still returns the state", async () => {
  const p = await newPlayer("Fail");
  await setWallet(p.id, { coins: 5, packs: 0 });
  const r = await act(p, "open_pack", { edition: "E1", count: 2, autoBuy: true });
  assertEquals([r.ok, r.error], [false, "no_coins"]);
  assertEquals(r.state.coins, 5);
  assertEquals((await wallet(p.id)).coins, 5);
  assertEquals((await act(p, "open_pack", { edition: "Z9" })).error, "bad_request");
  assertEquals((await act(p, "no-such-thing" as string).catch(() => ({ error: "threw" }))).error, "threw");
});

dbTest("grading turns a normal copy into a slab and feeds the monthly ranking", async () => {
  const p = await newPlayer("Grade");
  await setWallet(p.id, { coins: 1000 });
  await giveCards(p.id, { T004: 2 });
  const r = await act(p, "grade", { cardId: "T004" });
  assert(r.ok, r.message);
  assertEquals(r.result.slab.cardId, "T004");
  assert(GRADES.includes(r.result.slab.grade));
  assertEquals([r.result.isNew, r.result.hasNormal], [true, true]);
  assertEquals([r.state.collection.T004, r.state.gradedCards.length, r.state.coins], [1, 1, 1000 - 60]);
  const [month] = await sql`select graded from monthly_grading where player_id = ${p.id}`;
  assertEquals(month.graded, 1);
  assertEquals((await act(p, "grade", { cardId: "T005" })).error, "bad_card");
});

dbTest("a card with its normal copy and the 11 grades pays 25 gems, once", async () => {
  const p = await newPlayer("Complete");
  await giveCards(p.id, { T001: 1 });
  for (const grade of GRADES) await giveSlab(p.id, "T001", grade);
  const gems = (await wallet(p.id)).gems;
  const r = await act(p, "claim_daily");
  assertEquals([r.completeGems, r.state.gems], [25, gems + 10 + 25]);
  assertEquals((await act(p, "sync")).completeGems, 0);
  const [progress] = await sql`select complete_cards, graded_pairs from player_progress where player_id = ${p.id}`;
  assertEquals([progress.completeCards, progress.gradedPairs], [1, 11]);
});

dbTest("recycling keeps one copy of each card and the best slab of each grade", async () => {
  const p = await newPlayer("Recycle");
  await giveCards(p.id, { T001: 4, T004: 2 });
  await giveSlab(p.id, "T004", 7);
  await giveSlab(p.id, "T004", 7);
  await giveSlab(p.id, "T004", 9);
  const coins = (await wallet(p.id)).coins;

  const normal = await act(p, "recycle", { kind: "normal", cardId: "T001", count: 2 });
  assertEquals([normal.result.gain, normal.state.collection.T001], [10, 2]);
  assertEquals((await act(p, "recycle", { kind: "normal", cardId: "T001", count: 5, dupsOnly: true })).result.count, 1);
  assertEquals((await act(p, "recycle", { kind: "normal", cardId: "T001", dupsOnly: true })).error, "no_dup");

  const all = await act(p, "recycle", { kind: "all_normal" });
  assertEquals([all.result.count, all.state.collection.T004], [1, 1]);

  const slabs = await act(p, "recycle", { kind: "slabs" });
  assertEquals(slabs.result.count, 1);   // the second grade-7 slab
  assertEquals(slabs.result.gain, Math.round(60 * 0.45));
  assertEquals(slabs.state.gradedCards.length, 2);
  assertEquals((await act(p, "recycle", { kind: "slabs" })).error, "no_dup");
  assertEquals((await act(p, "recycle", { kind: "weird" })).error, "bad_request");
  assertEquals(slabs.state.coins, coins + 10 + 5 + 35 + slabs.result.gain);
});

dbTest("daily bonus builds a streak and can only be taken once a day", async () => {
  const p = await newPlayer("Daily");
  const first = await act(p, "claim_daily");
  assertEquals([first.result.gain, first.result.streak], [100, 1]);
  assertEquals((await act(p, "claim_daily")).error, "daily_taken");
  await sql`update players set last_daily_on = ${parisDay(-1)}::date, daily_streak = 3 where id = ${p.id}`;
  const next = await act(p, "claim_daily");
  assertEquals([next.result.streak, next.result.gain], [4, 100 + 25 * 3]);
});

dbTest("free pack timer, buying a pack and skipping the timer", async () => {
  const p = await newPlayer("Timer");
  assertEquals((await act(p, "free_pack")).result.granted, false);
  await sql`update players set next_free_pack_at = now() - interval '1 minute' where id = ${p.id}`;
  const granted = await act(p, "free_pack");
  assertEquals([granted.result.granted, granted.state.packs], [true, 3]);
  assertEquals((await act(p, "buy_pack")).state.coins, 450);
  const skip = await act(p, "skip_timer");
  assertEquals([skip.state.gems, skip.state.packs], [75, 5]);
  await setWallet(p.id, { coins: 0, gems: 0 });
  assertEquals((await act(p, "buy_pack")).error, "no_coins");
  assertEquals((await act(p, "skip_timer")).error, "no_gems");
});

/** The answer of a round, which never leaves the server. */
const answerOf = async (roundId: string) => (await sql<{ cardId: string }[]>`select card_id from game_rounds where id = ${roundId}`)[0].cardId;

dbTest("mini-games: rounds are server-side, answers pay once", async () => {
  const p = await newPlayer("Game");
  const start = await act(p, "game_start", { mode: "pixel" });
  assert(start.ok, start.message);
  const answer = await answerOf(start.result.roundId);
  assertEquals(start.result.options.length, 4);
  assert(start.result.options.some((o: { id: string }) => o.id === answer));
  assertEquals(start.result.target, undefined);
  assertEquals(start.state.games.pixel, 1);
  const coins = start.state.coins;

  const right = await act(p, "game_answer", { mode: "pixel", roundId: start.result.roundId, cardId: answer });
  assertEquals([right.result.ok, right.result.reward], [true, start.result.reward]);
  assertEquals(right.state.coins, coins + start.result.reward);
  assertEquals((await act(p, "game_answer", { mode: "pixel", roundId: start.result.roundId, cardId: answer })).error, "no_round");

  const second = await act(p, "game_start", { mode: "zoom" });
  const secondAnswer = await answerOf(second.result.roundId);
  const wrong = await act(p, "game_answer", { mode: "zoom", roundId: second.result.roundId, cardId: "nope" });
  assertEquals([wrong.result.ok, wrong.result.reward, wrong.result.correctId], [false, 0, secondAnswer]);
  assertEquals((await act(p, "game_start", { mode: "chess" })).error, "bad_request");
  assertEquals((await act(p, "game_answer", { mode: "zoom", roundId: "not-a-uuid", cardId: "x" })).error, "no_round");

  await act(p, "game_start", { mode: "pixel" });
  await act(p, "game_start", { mode: "pixel" });
  assertEquals((await act(p, "game_start", { mode: "pixel" })).error, "no_plays");
});

dbTest("mini-games: the browser gets a crop under a random name, never the card", async () => {
  const p = await newPlayer("Crop");
  for (const mode of ["pixel", "zoom"]) {
    const start = await act(p, "game_start", { mode });
    assert(start.ok, start.message);
    const answer = await answerOf(start.result.roundId);
    const [crop] = await sql<{ path: string; variant: string }[]>`select path, variant from card_crops where card_id = ${answer} and path = ${start.result.crop.split("/").pop()}`;
    assert(crop, "the crop belongs to the card of the round");
    assert(crop.variant.startsWith(mode));
    assert(start.result.crop.includes("/card-crops/"));
    assertEquals(Object.keys(start.images), [], "the image of the card is not revealed");
    await act(p, "game_answer", { mode, roundId: start.result.roundId, cardId: answer });
  }
});

dbTest("mini-games: a card without a pre-rendered crop is never drawn, and no crop means no game", async () => {
  const p = await newPlayer("NoCrop");
  await sql`delete from card_crops where variant like 'pixel:%' and card_id <> 'T001'`;
  try {
    for (let i = 0; i < 3; i++) {
      const start = await act(p, "game_start", { mode: "pixel" });
      assertEquals(await answerOf(start.result.roundId), "T001");
    }
    await sql`delete from card_crops where variant like 'zoom:%'`;
    const none = await act(p, "game_start", { mode: "zoom" });
    assertEquals([none.ok, none.error, none.state.games.zoom], [false, "unavailable", 0]);
  } finally {
    await seedCrops();
  }
});

dbTest("betting wins or loses the stake", async () => {
  const p = await newPlayer("Bet");
  await setWallet(p.id, { coins: 1000 });
  const r = await act(p, "bet", { bet: 100, pick: 1 });
  assertEquals(r.state.coins, 1000 - 100 + r.result.gain);
  assert(r.result.gain === 0 || r.result.gain === 270);
  assertEquals((await act(p, "bet", { bet: 7, pick: 1 })).error, "bad_request");
  assertEquals((await act(p, "bet", { bet: 100, pick: 3 })).error, "bad_request");
  await setWallet(p.id, { coins: 5 });
  assertEquals((await act(p, "bet", { bet: 10, pick: 0 })).error, "no_coins");
});

dbTest("a guest with many graded cards is imported in one go, every value and the acquisition order kept", async () => {
  const id = crypto.randomUUID();
  await sql`insert into auth.users (id) values (${id})`;
  const gradedCards = Array.from({ length: 110 }, (_, i) => ({
    cardId: CARD_IDS[i % 6], grade: GRADES[i % GRADES.length], isBlackLabel: GRADES[i % GRADES.length] === 10 && i % 2 === 0,
    subgrades: { centering: 1 + (i % 10), corners: 7.5, edges: 8, surface: 9.5 },
  }));
  const first = await act({ id, discordId: null, displayName: "Importer", avatarUrl: null }, "sync", { guest: { gradedCards } });
  assert(first.ok && first.imported);
  assertEquals(first.state.gradedCards.length, 110);

  const rows = await sql<{ cardId: string; grade: number; blackLabel: boolean; centering: number; corners: number; edges: number; surface: number }[]>`
    select card_id, grade, black_label, centering, corners, edges, surface from slabs where owner_id = ${id} order by acquired_at`;
  // the same slabs, in the order they were given: later ones were acquired later
  assertEquals([...rows], gradedCards.map((g) => ({
    cardId: g.cardId, grade: g.grade, blackLabel: g.isBlackLabel, centering: g.subgrades.centering, corners: 7.5, edges: 8, surface: 9.5,
  })));
  assertEquals((await sql`select count(distinct uid)::int as n from slabs where owner_id = ${id}`)[0].n, 110);
});

dbTest("a certificate number that is already taken is redrawn for that slab only", async () => {
  const p = await newPlayer("Certs");
  await giveSlab(p.id, "T001", 5);
  const [{ uid: taken }] = await sql<{ uid: string }[]>`select uid from slabs where owner_id = ${p.id}`;
  // 1st slab hits an existing number, the 2nd and 3rd draw the same new one (only the 2nd keeps it), then all numbers are free
  const queue = [taken, "SLAB-DUPONE", "SLAB-DUPONE", "SLAB-FRESH1", "SLAB-FRESH2"];
  const slab = (grade: number) => ({ cardId: "T002", grade, isBlackLabel: false, subgrades: { centering: grade, corners: grade, edges: grade, surface: grade } });

  const created = await sql.begin((tx) => createSlabs(tx, p.id, [slab(3), slab(4), slab(6)], () => queue.shift()!));
  assertEquals(created.map((s) => s.grade), [3, 4, 6]);   // in the order given, whatever the attempt
  assertEquals(new Set(created.map((s) => s.uid)).size, 3);
  assertEquals(created[1].uid, "SLAB-DUPONE");
  assertEquals((await sql`select count(*)::int as n from slabs where owner_id = ${p.id}`)[0].n, 4);
  assertEquals(await sql.begin((tx) => createSlabs(tx, p.id, [])), []);   // nothing to create, nothing to ask the database
});

dbTest("a taken Discord name gets the first free suffix, ignoring case, even past the first 50 candidates", async () => {
  // CROWD, CROWD1 ... CROWD55 are taken (stored in capitals)
  for (const name of ["CROWD", ...Array.from({ length: 55 }, (_, i) => "CROWD" + (i + 1))]) {
    const id = crypto.randomUUID();
    await sql`insert into auth.users (id) values (${id})`;
    await sql`insert into players (id, username, next_free_pack_at) values (${id}, ${name}, now())`;
  }
  const id = crypto.randomUUID();
  await sql`insert into auth.users (id) values (${id})`;
  await act({ id, discordId: null, displayName: "Crowd", avatarUrl: null }, "sync");
  assertEquals((await sql`select username from players where id = ${id}`)[0].username, "Crowd56");
});

dbTest("accounts created at the same moment with the same Discord name all get their own username", async () => {
  const users = await Promise.all(Array.from({ length: 6 }, async () => {
    const id = crypto.randomUUID();
    await sql`insert into auth.users (id) values (${id})`;
    return { id, discordId: null, displayName: "Racer", avatarUrl: null };
  }));
  const results = await Promise.all(users.map((u) => act(u, "sync")));
  assert(results.every((r) => r.ok && r.created));
  const names = (await sql<{ username: string }[]>`select username from players where id = any(${users.map((u) => u.id)}::uuid[])`).map((r) => r.username);
  assertEquals(new Set(names.map((n) => n.toLowerCase())).size, 6);
  assert(names.every((n) => n.startsWith("Racer")));
});

dbTest("actions declared read-only change nothing in the database", async () => {
  const p = await newPlayer("Reader");
  await giveCards(p.id, { T001: 2, T004: 1 });
  await giveSlab(p.id, "T004", 9);
  const tables = (await sql<{ name: string }[]>`
    select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1`).map((t) => t.name);
  const checksums = async () => Object.fromEntries(await Promise.all(tables.map(async (t) =>
    [t, (await sql`select md5(coalesce(string_agg(r::text, ',' order by r::text), '')) as sum from ${sql(t)} r`)[0].sum])));

  // The admin ones refuse a player: admin.test.ts runs them as an admin
  const readOnlyActions = Object.entries(actions).filter(([name, handler]) => handler.readOnly && !Object.hasOwn(adminActions, name)).map(([name]) => name);
  assert(readOnlyActions.includes("sync") && readOnlyActions.includes("market_browse"), readOnlyActions.join());
  const before = await checksums();
  for (const name of readOnlyActions) {
    assert((await act(p, name)).ok, name);
    assertEquals(await checksums(), before, `${name} changed the database`);
  }
});

dbTest("a large slab collection is read page by page, complete and in order, even when many share a timestamp", async () => {
  const p = await newPlayer("Pages");
  // 130 slabs with identical acquisition times: the page boundaries fall inside a run of ties
  await sql`insert into slabs (uid, card_id, owner_id, grade, black_label, centering, corners, edges, surface, acquired_at)
    select 'PG-' || ${p.id.slice(0, 8)} || '-' || g, 'T001', ${p.id}, 5, false, 5, 5, 5, 5, '2026-01-01 00:00:00+00' from generate_series(1, 90) g`;
  await sql`insert into slabs (uid, card_id, owner_id, grade, black_label, centering, corners, edges, surface, acquired_at)
    select 'PH-' || ${p.id.slice(0, 8)} || '-' || g, 'T002', ${p.id}, 6, false, 6, 6, 6, 6, '2026-02-01 00:00:00+00' from generate_series(1, 40) g`;
  const expected = (await sql<{ uid: string }[]>`select uid from slabs where owner_id = ${p.id} order by acquired_at desc, id`).map((r) => r.uid);
  const state = (await act(p, "sync")).state;
  assertEquals(state.gradedCards.map((s: { uid: string }) => s.uid), expected);
  assertEquals(expected.length, 130);
  assertEquals(new Set(expected).size, 130);   // no slab twice, none missing
});

finishTests();
