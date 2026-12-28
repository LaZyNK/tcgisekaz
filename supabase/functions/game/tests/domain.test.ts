import { assert, assertAlmostEquals, assertEquals, assertNotEquals } from "@std/assert";
import { ACHIEVEMENTS } from "../domain/achievements.ts";
import { rollGrade, rollSlab } from "../domain/grading.ts";
import { sanitizeGuestImport } from "../domain/guest-import.ts";
import { countItems, normalizeItemRequest } from "../domain/items.ts";
import { rewardForRank } from "../domain/monthly.ts";
import { renderNotification } from "../domain/notifications.ts";
import { drawClassicPack, drawIsekazPack, dropWeight } from "../domain/packs.ts";
import { DAILY_QUESTS, dailyQuestsFor, pickQuests, weeklyQuestsFor } from "../domain/quests.ts";
import { duplicateSlabs, newSlabUid, slabRecycleValue } from "../domain/slabs.ts";
import type { Card, CardCatalog, Slab } from "../domain/types.ts";
import { GRADES } from "../config/grading.ts";
import { BANNER_RARITY_WEIGHTS } from "../config/rarity.ts";
import { RARITIES } from "../domain/enums.ts";
import { monthStart, parisDay, weekStart } from "../utils/dates.ts";
import { pickWeighted } from "../utils/random.ts";
import { clampInt, toInt } from "../utils/validation.ts";

const card = (id: string, rarity: Card["rarity"], edition = "E1", handmade = false): Card => ({ id, name: "Card " + id, rarity, edition, series: null, handmade });
const CATALOG: CardCatalog = (() => {
  const list = [card("a", "C"), card("b", "UC"), card("c", "R"), card("d", "UR"), card("e", "SEC"), card("i1", "C", "E4"), card("i2", "SEC", "E4", true)];
  return { list, byId: new Map(list.map((c) => [c.id, c])) };
})();
const slab = (id: string, cardId: string, grade: number, quality: number): Slab => ({
  id, uid: id, cardId, grade, isBlackLabel: false, quality, subgrades: { centering: grade, corners: grade, edges: grade, surface: grade },
});

Deno.test("grading only yields real grades, black labels are 10s with perfect subgrades", () => {
  for (let i = 0; i < 500; i++) {
    const s = rollSlab("a");
    assert(GRADES.includes(s.grade));
    if (s.isBlackLabel) assertEquals([s.grade, s.subgrades.surface, s.subgrades.centering], [10, 10, 10]);
    assert(s.subgrades.centering >= s.grade && s.subgrades.centering <= 10);
  }
  const seen = new Set(Array.from({ length: 3000 }, rollGrade));
  assertEquals(seen.size, GRADES.length);
});

Deno.test("packs have the right size, a guaranteed rare slot and Isekaz cards on top", () => {
  const classic = CATALOG.list.filter((c) => c.edition === "E1");
  for (let i = 0; i < 100; i++) {
    const pack = drawClassicPack(classic);
    assertEquals(pack.length, 5);
    assert(["R", "UR", "SEC"].includes(pack[4].rarity));
  }
  const iso = drawIsekazPack(classic, CATALOG.list.filter((c) => c.edition === "E4"));
  assertEquals(iso.length, 10);
  assertEquals(iso[9].edition, "E4");
  assert(iso.slice(0, 9).every((c) => c.edition === "E1"));
});

Deno.test("the Chibi booster has the same odds of a secret card as the other classic boosters", () => {
  const edition = (id: string, counts: Partial<Record<Card["rarity"], number>>) =>
    Object.entries(counts).flatMap(([rarity, n]) => Array.from({ length: n }, (_, i) => card(`${rarity}${i}`, rarity as Card["rarity"], id)));
  const share = (pool: Card[]) => {
    const weight = (cards: Card[]) => cards.reduce((sum, c) => sum + dropWeight(c), 0);
    return weight(pool.filter((c) => c.rarity === "SEC")) / weight(pool);
  };
  const origins = edition("E1", { C: 12, UC: 9, R: 5, UR: 3, SEC: 1 });
  const chibi = edition("E5", { C: 24, UC: 18, R: 10, UR: 6, SEC: 10 });
  const rare = (pool: Card[]) => pool.filter((c) => ["R", "UR", "SEC"].includes(c.rarity));
  assertAlmostEquals(share(chibi), share(origins), 1e-12);
  assertAlmostEquals(share(rare(chibi)), share(rare(origins)), 1e-12);
});

Deno.test("duplicate slabs keep the best one of each card and grade", () => {
  const slabs = [slab("1", "a", 7, 28), slab("2", "a", 7, 30), slab("3", "a", 7, 26), slab("4", "a", 9, 36), slab("5", "b", 7, 28)];
  assertEquals(duplicateSlabs(slabs).map((s) => s.id).sort(), ["1", "3"]);
  assertEquals(slabRecycleValue(slab("x", "d", 10, 40), CATALOG.byId.get("d")), Math.round(120 * 0.9));
  assertEquals(slabRecycleValue(slab("x", "gone", 10, 40), undefined), 0);
  assertNotEquals(newSlabUid(), newSlabUid());
  assert(/^SLAB-[A-Z2-9]{6}$/.test(newSlabUid()));
});

Deno.test("guest import is capped and ignores unknown cards, bad grades and junk", () => {
  assertEquals(sanitizeGuestImport("junk", CATALOG).coins, 600);
  const imported = sanitizeGuestImport({
    coins: -5, gems: "1e9", packs: 99, collection: { a: 99, zzz: 3, b: -2 },
    gradedCards: [null, { cardId: "a", grade: 10, isBlackLabel: true }, { cardId: "a", grade: 5.5 }, { cardId: "ghost", grade: 3 }],
  }, CATALOG);
  assertEquals([imported.coins, imported.gems, imported.packs], [0, 300, 20]);
  assertEquals(imported.collection, { a: 30 });
  assertEquals(imported.slabs.length, 1);
  assertEquals(imported.slabs[0].isBlackLabel, true);
  const many = sanitizeGuestImport({ collection: Object.fromEntries(CATALOG.list.map((c) => [c.id, 30])) }, CATALOG);
  assert(Object.values(many.collection).reduce((n, q) => n + q, 0) <= 400);
});

Deno.test("trade item requests are normalized", () => {
  const r = normalizeItemRequest({ cards: { a: 2, b: 0, c: -1, d: 99, e: "3" }, slabs: ["x", "x", 5] });
  assertEquals(r, { cards: { a: 2, e: 3 }, slabUids: ["x", "5"] });
  assertEquals(countItems(r), 7);
  assertEquals(normalizeItemRequest(null), { cards: {}, slabUids: [] });
  assertEquals(normalizeItemRequest({ slabs: Array.from({ length: 50 }, (_, i) => "s" + i) }).slabUids.length, 30);
});

Deno.test("quests are deterministic per day and week", () => {
  assertEquals(dailyQuestsFor("2026-11-28").map((q) => q.id), dailyQuestsFor("2026-11-28").map((q) => q.id));
  assertEquals(dailyQuestsFor("2026-11-28").length, 3);
  assertEquals(new Set(weeklyQuestsFor("2026-11-23").map((q) => q.id)).size, 3);
  const days = new Set(Array.from({ length: 20 }, (_, i) => dailyQuestsFor(`2026-12-${String(i + 1).padStart(2, "0")}`).map((q) => q.id).join()));
  assert(days.size > 1);
  assertEquals(pickQuests(DAILY_QUESTS, "x", 100).length, DAILY_QUESTS.length);
});

Deno.test("achievements: ids are unique and progress is capped at the target", () => {
  assertEquals(new Set(ACHIEVEMENTS.map((a) => a.id)).size, ACHIEVEMENTS.length);
  const facts = {
    stats: { packsOpened: 9999, cardsGraded: 0, gamesWon: 0, cardsRecycled: 0, discoveries: 0, tradesCompleted: 0, sales: 0, purchases: 0 },
    ownedCardIds: new Set(["i1", "i2", "e"]), hasGemMint: false, hasBlackLabel: true, completedCards: 0, dailyStreak: 8, bonusesClaimed: 1,
  };
  const progress = (id: string) => ACHIEVEMENTS.find((a) => a.id === id)!.progress(facts, CATALOG);
  assertEquals(progress("pk500"), [500, 500]);
  assertEquals(progress("sec1"), [1, 1]);
  assertEquals(progress("iskall"), [2, 2]);
  assertEquals(progress("isk5"), [2, 5]);
  assertEquals([progress("black"), progress("gem10"), progress("st7"), progress("disc")], [[1, 1], [0, 1], [7, 7], [1, 2]]);
  assertEquals(progress("ucall"), [3, CATALOG.list.length]);
});

Deno.test("monthly rewards by rank", () => {
  assertEquals([1, 2, 3, 4, 10].map((r) => rewardForRank(r)?.coins), [500, 300, 200, 100, 100]);
  assertEquals(rewardForRank(11), undefined);
  assertEquals(rewardForRank(1)?.champion, true);
});

Deno.test("notifications are rendered in French with the player and card names", () => {
  assertEquals(renderNotification({ kind: "trade_accepted", counterpartName: "Ann", cardId: null, amount: null }, CATALOG), "Ann a accepté ton échange !");
  assert(renderNotification({ kind: "trade_declined", counterpartName: null, cardId: null, amount: null }, CATALOG).startsWith("Un joueur a refusé"));
  assertEquals(renderNotification({ kind: "listing_sold", counterpartName: "Bo", cardId: "c", amount: 63 }, CATALOG),
    "Bo t'a acheté « Card c » : +🪙 63 (taxe 10 % déduite).");
});

Deno.test("dates follow Paris time and period starts line up", () => {
  assert(/^\d{4}-\d{2}-\d{2}$/.test(parisDay()));
  assert(parisDay(-1) < parisDay() && parisDay() < parisDay(1));
  assert(weekStart() <= parisDay());
  assertEquals(new Date(weekStart() + "T12:00:00Z").getUTCDay(), 1);   // Monday
  assert(/^\d{4}-\d{2}-01$/.test(monthStart()));
  assert(monthStart(1) < monthStart());
  assertEquals(monthStart(12).slice(0, 4), String(Number(monthStart().slice(0, 4)) - 1));
});

Deno.test("input helpers never trust the browser", () => {
  assertEquals([toInt("12.9"), toInt("x"), toInt(undefined, 5), toInt(null)], [12, 0, 5, 0]);
  assertEquals([clampInt(50, 1, 10), clampInt(-3, 1, 10), clampInt("abc", 1, 10, 4), clampInt(0, 1, 10, 1)], [10, 1, 4, 1]);
});

Deno.test("banner booster: the rarities come out at the chances shown on the site", () => {
  const draws = 40_000;
  const count: Record<string, number> = { C: 0, UC: 0, R: 0, UR: 0, SEC: 0 };
  for (let i = 0; i < draws; i++) count[pickWeighted(RARITIES, (r) => BANNER_RARITY_WEIGHTS[r])]++;
  for (const r of RARITIES) {
    const share = 100 * count[r] / draws;
    assert(Math.abs(share - BANNER_RARITY_WEIGHTS[r]) < 1.5, `${r}: ${share}`);
  }
  for (let i = 0; i < 50; i++) assertEquals(pickWeighted(["SEC"] as const, (r) => BANNER_RARITY_WEIGHTS[r]), "SEC");
});
