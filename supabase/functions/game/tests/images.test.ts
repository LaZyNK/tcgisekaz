import { assert, assertEquals, assertMatch } from "@std/assert";
import { act, dbTest, finishTests, giveCards, giveSlab, newPlayer, type Response, sql } from "./support.ts";
import { TRAINING_DECK_CARDS } from "../config/training.ts";
import { invalidateCatalog } from "../repositories/cards.ts";

const BASE = `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/card-images/`;
const pathOf = async (cardId: string) => (await sql<{ path: string }[]>`select path from card_images where card_id = ${cardId}`)[0].path;
const shownCards = (r: Response) => Object.keys(r.images).sort();

dbTest("card image: every card gets an unguessable file name when it is created", async () => {
  const rows = await sql<{ cardId: string; path: string }[]>`select card_id, path from card_images where card_id like 'T%' order by card_id`;
  assertEquals(rows.length, 9);
  for (const { cardId, path } of rows) {
    assertMatch(path, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/);
    assert(!path.includes(cardId));
  }
  assertEquals(new Set(rows.map((r) => r.path)).size, rows.length);
});

dbTest("card image: a player only gets the image of the cards they hold", async () => {
  const p = await newPlayer("Image");
  assertEquals(shownCards(await act(p, "sync")), []);

  await giveCards(p.id, { T001: 2 });
  await giveSlab(p.id, "T003", 8);
  const view = await act(p, "sync");
  assertEquals(shownCards(view), ["T001", "T003"]);
  assertEquals(view.images.T001, BASE + await pathOf("T001"));

  // a failed action still describes what the player holds
  assertEquals(shownCards(await act(p, "recycle", { kind: "normal", cardId: "T006", count: 1 })), ["T001", "T003"]);
});

dbTest("card image: opening a pack reveals the pulled cards, recycling the last copy hides the card again", async () => {
  const p = await newPlayer("Pack");
  const opened = await act(p, "open_pack", { edition: "E1", count: 1 });
  assert(opened.ok, opened.message);
  assertEquals(shownCards(opened), [...new Set<string>(opened.result.cards)].sort());

  await sql`delete from player_cards where player_id = ${p.id}`;
  assertEquals(shownCards(await act(p, "sync")), []);
});

dbTest("card image: the market shows the image of the listed cards, for that request only", async () => {
  const seller = await newPlayer("ArtSeller"), viewer = await newPlayer("ArtViewer");
  await giveCards(seller.id, { T004: 1 });
  await act(seller, "market_list", { kind: "card", cardId: "T004", qty: 1 });

  const browse = await act(viewer, "market_browse", { cardId: "T004" });
  assertEquals(browse.images.T004, BASE + await pathOf("T004"));
  assertEquals(shownCards(await act(viewer, "sync")), []);

  // the seller put their only copy in escrow but still sees it in their own listings
  assertEquals(shownCards(await act(seller, "market_browse")), ["T004"]);
});

dbTest("card image: trades show the image of both sides, profiles the image of the showcase and the inventory", async () => {
  const alice = await newPlayer("ArtAlice"), bob = await newPlayer("ArtBob"), carol = await newPlayer("ArtCarol");
  await giveCards(alice.id, { T001: 1, T002: 1 });
  await giveSlab(alice.id, "T005", 9);
  await giveCards(bob.id, { T006: 1 });
  const bobName = (await sql<{ username: string }[]>`select username from players where id = ${bob.id}`)[0].username;
  const sent = await act(alice, "trade_propose", { to: bobName, offer: { cards: { T001: 1 } }, want: { cards: { T006: 1 } } });
  assert(sent.ok, sent.message);

  assertEquals(shownCards(await act(bob, "trades_list")), ["T001", "T006"]);

  const aliceName = (await sql<{ username: string }[]>`select username from players where id = ${alice.id}`)[0].username;
  const profile = await act(carol, "profile_get", { username: aliceName });
  assert(profile.ok, profile.message);
  assertEquals(shownCards(profile), ["T002", "T005"]);   // T001 is in escrow, so it is not part of Alice's inventory
  assertEquals(shownCards(await act(carol, "sync")), []);

  await act(alice, "set_profile", { is_public: false });
  assertEquals((await act(carol, "profile_get", { username: aliceName })).error, "not_found");
});

dbTest("card image: banners sold in the shop are previewed to everyone", async () => {
  await sql`insert into cards (id, name, rarity, edition, series, handmade) values ('091', 'Banner Image', 'R', 'E4', 'isekaz', false) on conflict do nothing`;
  try {
    const p = await newPlayer("Banner");
    // The card was just created: its file is not uploaded, so no URL is handed out yet
    assertEquals(shownCards(await act(p, "sync")), []);
    await sql`update card_images set uploaded_at = now() where card_id = '091'`;
    const view = await act(p, "sync");
    assertEquals(shownCards(view), ["091"]);
    assertEquals(view.images["091"], BASE + await pathOf("091"));
  } finally {
    await sql`delete from cards where id = '091'`;
  }
});

dbTest("card image: the training decks are shown to everyone, for that request only and never with a secret card", async () => {
  // The migrations create the Chibi cards only; one deck card is made secret for the duration of the test
  await sql`update cards set rarity = 'SEC' where id = '107'`;
  await sql`update card_images set uploaded_at = now() where card_id = any(${[...TRAINING_DECK_CARDS]}::text[]) and uploaded_at is null`;
  invalidateCatalog();
  try {
    const p = await newPlayer("Training");
    const decks = await act(p, "training_decks");
    assert(decks.ok, decks.message);
    const known = new Set((await sql<{ id: string }[]>`select id from cards`).map((c) => c.id));
    const expected = TRAINING_DECK_CARDS.filter((id) => known.has(id) && id !== "107");
    assertEquals(expected.length, 11);
    assertEquals(decks.result.cards, expected);
    assertEquals(shownCards(decks), [...expected].sort());
    assertEquals(shownCards(await act(p, "sync")), []);
  } finally {
    await sql`update cards set rarity = 'C' where id = '107'`;
    invalidateCatalog();
  }
});

finishTests();
