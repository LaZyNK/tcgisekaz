import { assert, assertEquals } from "@std/assert";
import { act, dbTest, finishTests, giveCards, giveSlab, newPlayer, setWallet, sql, wallet } from "./support.ts";

const slabUidsOf = async (id: string) => (await sql<{ uid: string }[]>`select uid from slabs where owner_id = ${id} order by uid`).map((r) => r.uid);

dbTest("market: normal cards sell at a fixed price, the seller is paid minus tax and notified", async () => {
  const seller = await newPlayer("Seller"), buyer = await newPlayer("Buyer");
  await giveCards(seller.id, { T004: 3 });
  const coins = (await wallet(seller.id)).coins;

  const listed = await act(seller, "market_list", { kind: "card", cardId: "T004", qty: 2 });
  assertEquals([listed.result.listed, listed.result.price, listed.state.collection.T004], [2, 70, 1]);
  assertEquals((await act(seller, "market_list", { kind: "card", cardId: "T004", qty: 2 })).error, "bad_card");

  const browse = await act(buyer, "market_browse", { cardId: "T004" });
  const sellerName = (await sql<{ username: string }[]>`select username from players where id = ${seller.id}`)[0].username;
  const listing = browse.result.listings.find((l: { seller: string }) => l.seller === sellerName);
  assertEquals(browse.result.listings.filter((l: { seller: string }) => l.seller === sellerName).length, 2);
  const bought = await act(buyer, "market_buy", { id: listing.id });
  assert(bought.ok, bought.message);
  assertEquals([bought.state.collection.T004, bought.state.coins], [1, 600 - 70]);

  assertEquals((await wallet(seller.id)).coins, coins + 63);
  const sellerView = await act(seller, "sync");
  assertEquals(sellerView.received.length, 1);
  assert(sellerView.received[0].includes("Delta") && sellerView.received[0].includes("+🪙 63"), sellerView.received[0]);
  assertEquals((await act(seller, "sync")).received, []);   // delivered once

  const [stats] = await sql`select sales from player_stats where player_id = ${seller.id}`;
  assertEquals(stats.sales, 1);
  assertEquals((await act(buyer, "market_buy", { id: listing.id })).error, "not_found");
});

dbTest("market: slabs are priced freely, can be cancelled, and move with their certificate", async () => {
  const seller = await newPlayer("SlabSeller"), buyer = await newPlayer("SlabBuyer");
  const uid = await giveSlab(seller.id, "T005", 9);
  assertEquals((await act(seller, "market_list", { kind: "slab", uid, price: 5 })).error, "bad_price");
  const listed = await act(seller, "market_list", { kind: "slab", uid, price: 300 });
  assert(listed.ok, listed.message);
  assertEquals(listed.state.gradedCards.length, 0);   // in escrow
  const mine = (await act(seller, "market_browse")).result.mine;
  assertEquals([mine.length, mine[0].kind, mine[0].slab.grade], [1, "slab", 9]);

  const cancelled = await act(seller, "market_cancel", { id: mine[0].id });
  assertEquals(cancelled.state.gradedCards.map((g: { uid: string }) => g.uid), [uid]);
  assertEquals((await act(seller, "market_cancel", { id: mine[0].id })).error, "not_found");

  await act(seller, "market_list", { kind: "slab", uid, price: 300 });
  const id = (await act(seller, "market_browse")).result.mine[0].id;
  assertEquals((await act(seller, "market_buy", { id })).error, "bad_request");   // not your own
  const bought = await act(buyer, "market_buy", { id });
  assertEquals([bought.state.gradedCards.map((g: { uid: string }) => g.uid), bought.state.coins], [[uid], 300]);
  assertEquals((await act(seller, "sync")).received.length, 1);
  assertEquals((await act(seller, "sync")).state.coins, 600 + 270);
});

dbTest("market: a player cannot list more than 20 items or buy without coins", async () => {
  const seller = await newPlayer("Many");
  await giveCards(seller.id, { T001: 25 });
  assertEquals((await act(seller, "market_list", { kind: "card", cardId: "T001", qty: 10 })).ok, true);
  assertEquals((await act(seller, "market_list", { kind: "card", cardId: "T001", qty: 10 })).ok, true);
  assertEquals((await act(seller, "market_list", { kind: "card", cardId: "T001", qty: 1 })).error, "too_many");
  const poor = await newPlayer("Poor");
  await setWallet(poor.id, { coins: 1 });
  const listing = (await act(poor, "market_browse", { cardId: "T001" })).result.listings[0];
  assertEquals((await act(poor, "market_buy", { id: listing.id })).error, "no_coins");
  assertEquals((await act(poor, "market_list", { kind: "nothing" })).error, "bad_request");
});

dbTest("market: two buyers racing for one listing, exactly one gets it", async () => {
  const seller = await newPlayer("RaceSeller");
  await giveCards(seller.id, { T006: 1 });
  await act(seller, "market_list", { kind: "card", cardId: "T006", qty: 1 });
  const id = (await act(seller, "market_browse")).result.mine[0].id;
  const [a, b] = await Promise.all([newPlayer("RaceA"), newPlayer("RaceB")]);
  await setWallet(a.id, { coins: 1000 });
  await setWallet(b.id, { coins: 1000 });

  const results = await Promise.all([act(a, "market_buy", { id }), act(b, "market_buy", { id })]);
  assertEquals(results.filter((r) => r.ok).length, 1);
  assertEquals(results.filter((r) => !r.ok)[0].error, "not_found");
  const loser = results.find((r) => !r.ok)!;
  assertEquals(loser.state.coins, 1000);   // the loser is not charged
  assertEquals((await sql`select count(*)::int as n from player_cards where card_id = 'T006' and player_id in (${a.id}, ${b.id})`)[0].n, 1);
});

dbTest("market: two players buying from each other at the same time do not deadlock", async () => {
  const [a, b] = await Promise.all([newPlayer("CrossA"), newPlayer("CrossB")]);
  await giveCards(a.id, { T003: 1 });
  await giveCards(b.id, { T002: 1 });
  await act(a, "market_list", { kind: "card", cardId: "T003", qty: 1 });
  await act(b, "market_list", { kind: "card", cardId: "T002", qty: 1 });
  const listingOf = async (who: typeof a) => (await act(who, "market_browse")).result.mine[0].id;
  const [fromA, fromB] = [await listingOf(a), await listingOf(b)];
  for (let round = 0; round < 3; round++) {
    const [x, y] = await Promise.all([act(a, "market_buy", { id: fromB }), act(b, "market_buy", { id: fromA })]);
    if (round === 0) assert(x.ok && y.ok, `${x.message} ${y.message}`);
    if (round === 0) break;
  }
  assertEquals((await act(a, "sync")).state.collection.T002, 1);
  assertEquals((await act(b, "sync")).state.collection.T003, 1);
});

dbTest("trade: proposal escrows the offer, acceptance swaps both sides", async () => {
  const [alice, bob] = await Promise.all([newPlayer("Alice"), newPlayer("Bob")]);
  const aliceSlab = await giveSlab(alice.id, "T005", 8);
  const bobSlab = await giveSlab(bob.id, "T006", 10, true);
  await giveCards(alice.id, { T001: 3 });
  await giveCards(bob.id, { T002: 2 });
  const bobName = (await sql<{ username: string }[]>`select username from players where id = ${bob.id}`)[0].username;

  const sent = await act(alice, "trade_propose", { to: bobName, offer: { cards: { T001: 2 }, slabs: [aliceSlab] }, want: { cards: { T002: 1 }, slabs: [bobSlab] } });
  assert(sent.ok, sent.message);
  assertEquals([sent.state.collection.T001, sent.state.gradedCards.length], [1, 0]);   // escrowed
  assertEquals((await act(alice, "trade_propose", { to: bobName, offer: { cards: { T001: 2 } }, want: {} })).error, "missing");

  const sync = await act(bob, "sync");
  assertEquals(sync.result.pendingTrades, 1);
  const listed = (await act(bob, "trades_list")).result;
  assertEquals([listed.incoming.length, listed.outgoing.length], [1, 0]);
  const trade = listed.incoming[0];
  assertEquals([trade.offer.cards, trade.offer.slabs[0].uid, trade.want.slabs[0].isBlackLabel], [{ T001: 2 }, aliceSlab, true]);

  const accepted = await act(bob, "trade_accept", { id: trade.id });
  assert(accepted.ok, accepted.message);
  assertEquals(accepted.result.received.cards, { T001: 2 });
  assertEquals(accepted.result.received.slabs[0].uid, aliceSlab);
  assertEquals([accepted.state.collection, await slabUidsOf(bob.id)], [{ T001: 2, T002: 1 }, [aliceSlab]]);

  const aliceAfter = await act(alice, "sync");
  assertEquals([aliceAfter.state.collection, aliceAfter.state.gradedCards.map((g: { uid: string }) => g.uid)], [{ T001: 1, T002: 1 }, [bobSlab]]);
  assert(aliceAfter.received[0].includes("a accepté ton échange"));
  assertEquals((await act(bob, "trade_accept", { id: trade.id })).error, "not_found");
  assertEquals((await sql`select trades_completed from player_stats where player_id in (${alice.id}, ${bob.id})`).map((r) => r.tradesCompleted), [1, 1]);
  assertEquals((await act(alice, "trades_list")).result.history.length, 1);
});

dbTest("trade: accepting fails when the wanted cards are gone, declining and cancelling return the escrow", async () => {
  const [alice, bob] = await Promise.all([newPlayer("Ann"), newPlayer("Ben")]);
  await giveCards(alice.id, { T001: 2 });
  const bobSlab = await giveSlab(bob.id, "T004", 6);
  const bobName = (await sql<{ username: string }[]>`select username from players where id = ${bob.id}`)[0].username;

  await act(alice, "trade_propose", { to: bobName, offer: { cards: { T001: 2 } }, want: { slabs: [bobSlab] } });
  const id = (await act(bob, "trades_list")).result.incoming[0].id;
  await act(bob, "market_list", { kind: "slab", uid: bobSlab, price: 100 });   // the wanted slab is sold elsewhere
  const failed = await act(bob, "trade_accept", { id });
  assertEquals(failed.error, "missing");
  assertEquals((await act(alice, "sync")).state.collection.T001 ?? 0, 0);   // still in escrow

  const declined = await act(bob, "trade_decline", { id });
  assert(declined.ok, declined.message);
  const aliceBack = await act(alice, "sync");
  assertEquals(aliceBack.state.collection.T001, 2);
  assert(aliceBack.received[0].includes("a refusé ton échange"));

  await act(alice, "trade_propose", { to: bobName, offer: { cards: { T001: 1 } }, want: {} });
  const mine = (await act(alice, "trades_list")).result.outgoing[0];
  assertEquals((await act(bob, "trade_cancel", { id: mine.id })).error, "not_found");   // only the proposer cancels
  assertEquals((await act(alice, "trade_cancel", { id: mine.id })).state.collection.T001, 2);
  assertEquals((await act(alice, "trade_propose", { to: "nobody-here", offer: {}, want: {} })).error, "not_found");
  assertEquals((await act(alice, "trade_propose", { to: bobName, offer: {}, want: {} })).error, "bad_request");
});

dbTest("trade: proposals expire after 7 days and give the escrow back", async () => {
  const [alice, bob] = await Promise.all([newPlayer("Old"), newPlayer("Older")]);
  await giveCards(alice.id, { T002: 1 });
  const bobName = (await sql<{ username: string }[]>`select username from players where id = ${bob.id}`)[0].username;
  await act(alice, "trade_propose", { to: bobName, offer: { cards: { T002: 1 } }, want: {} });
  await sql`update trades set created_at = now() - interval '8 days' where proposer_id = ${alice.id}`;

  assertEquals((await act(bob, "trades_list")).result.incoming.length, 0);
  const id = (await sql<{ id: string }[]>`select id from trades where proposer_id = ${alice.id}`)[0].id;
  assertEquals((await act(bob, "trade_accept", { id })).error, "expired");
  const list = await act(alice, "trades_list");
  assertEquals([list.result.outgoing.length, list.result.history[0].status, list.state.collection.T002], [0, "expired", 1]);
});

dbTest("trade: simultaneous accept and cancel leave a consistent result", async () => {
  for (let i = 0; i < 5; i++) {
    const [alice, bob] = await Promise.all([newPlayer("Race1"), newPlayer("Race2")]);
    await giveCards(alice.id, { T001: 1 });
    const bobName = (await sql<{ username: string }[]>`select username from players where id = ${bob.id}`)[0].username;
    await act(alice, "trade_propose", { to: bobName, offer: { cards: { T001: 1 } }, want: {} });
    const id = (await act(alice, "trades_list")).result.outgoing[0].id;
    const [accept, cancel] = await Promise.all([act(bob, "trade_accept", { id }), act(alice, "trade_cancel", { id })]);
    assertEquals([accept.ok, cancel.ok].filter(Boolean).length, 1);
    const [a, b] = [await act(alice, "sync"), await act(bob, "sync")];
    assertEquals((a.state.collection.T001 ?? 0) + (b.state.collection.T001 ?? 0), 1);   // never duplicated, never lost
  }
});

dbTest("profile: public view, inventory for trading, username rules", async () => {
  const p = await newPlayer("Prof");
  await giveCards(p.id, { T001: 2, T004: 1 });
  await giveSlab(p.id, "T004", 9);
  const me = (await act(p, "profile_get")).result.profile;
  assertEquals([me.unique_cards, me.total_cards, me.graded_count, me.best_grade, me.is_public], [2, 3, 1, 9, true]);
  assertEquals([me.score, me.level], [1 + 5 + 2, 1 + Math.floor(Math.sqrt(8 / 3))]);
  assertEquals(me.showcase, [{ cardId: "T004", grade: 9, bl: false }]);

  const other = await newPlayer("Viewer");
  const seen = (await act(other, "profile_get", { username: me.username.toUpperCase() })).result.profile;
  assertEquals([seen.collection, seen.slabs.length], [{ T001: 2, T004: 1 }, 1]);

  const set = await act(p, "set_profile", { bio: "x".repeat(300), is_public: false });
  assertEquals([set.result.profile.bio.length, set.result.profile.is_public], [200, false]);
  assertEquals((await act(other, "profile_get", { username: me.username })).error, "not_found");
  assertEquals((await act(p, "profile_get")).ok, true);

  assertEquals((await act(p, "set_profile", { username: "no" })).error, "bad_name");
  assertEquals((await act(p, "set_profile", { username: "bad name!" })).error, "bad_name");
  const otherName = (await sql<{ username: string }[]>`select username from players where id = ${other.id}`)[0].username;
  await sql`update players set username_changed_at = null where id = ${p.id}`;
  assertEquals((await act(p, "set_profile", { username: otherName.toLowerCase() })).error, "name_taken");
  const renamed = await act(p, "set_profile", { username: "NewName_" + Math.floor(Math.random() * 1e6) });
  assert(renamed.ok, renamed.message);
  assertEquals((await act(p, "set_profile", { username: "Another-One" })).error, "name_cooldown");
});

dbTest("public views expose rankings without private identifiers", async () => {
  const p = await newPlayer("Board");
  await giveCards(p.id, { T006: 1 });
  const [row] = await sql`select * from leaderboard where username = (select username from players where id = ${p.id})`;
  assertEquals([row.score, row.level, row.uniqueCards], [30, 4, 1]);
  assertEquals(Object.keys(row).includes("userId") || Object.keys(row).includes("discordId") || Object.keys(row).includes("id"), false);
  await act(p, "set_profile", { is_public: false });
  assertEquals((await sql`select 1 from public_profiles where username = (select username from players where id = ${p.id})`).length, 0);
});

finishTests();
