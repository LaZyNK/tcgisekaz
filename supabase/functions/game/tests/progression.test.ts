import { assert, assertEquals } from "@std/assert";
import { act, dbTest, finishTests, newPlayer, setWallet, sql, wallet } from "./support.ts";
import { monthStart, parisDay, weekStart } from "../utils/dates.ts";

dbTest("quests: progress counts for the day and the week, rewards are claimed once", async () => {
  const p = await newPlayer("Quest");
  const quests = (await act(p, "quests_get")).result.quests;
  assertEquals([quests.daily.length, quests.weekly.length, quests.day, quests.week], [3, 3, parisDay(), weekStart()]);

  const quest = quests.daily[0];
  assertEquals((await act(p, "claim_quest", { id: quest.id })).error, "not_ready");
  await sql`insert into quest_progress (player_id, period, period_start, metric, value) values (${p.id}, 'daily', ${quests.day}, ${quest.metric}, ${quest.target})
    on conflict (player_id, period, period_start, metric) do update set value = ${quest.target}`;
  const coins = (await wallet(p.id)).coins;
  const claimed = await act(p, "claim_quest", { id: quest.id });
  assert(claimed.ok, claimed.message);
  assertEquals(claimed.state.coins, coins + quest.coins);
  assertEquals(claimed.result.quests.daily.find((q: { id: string }) => q.id === quest.id).claimed, true);
  assertEquals((await act(p, "claim_quest", { id: quest.id })).error, "already");
  assertEquals((await act(p, "claim_quest", { id: "nope" })).error, "bad_request");
});

dbTest("quests: gameplay actions advance the matching quests", async () => {
  const p = await newPlayer("Track");
  await setWallet(p.id, { packs: 5 });
  await act(p, "open_pack", { edition: "E1", count: 2 });
  await act(p, "claim_daily");
  const rows = await sql<{ period: string; metric: string; value: number }[]>`select period, metric, value from quest_progress where player_id = ${p.id} order by period, metric`;
  const get = (period: string, metric: string) => rows.find((r) => r.period === period && r.metric === metric)?.value;
  assertEquals([get("daily", "packs"), get("weekly", "packs"), get("daily", "daily"), get("weekly", "daily")], [2, 2, 1, 1]);
});

dbTest("quests: progress of past periods is dropped", async () => {
  const p = await newPlayer("Stale");
  await sql`insert into quest_progress (player_id, period, period_start, metric, value) values (${p.id}, 'daily', '2020-01-01', 'packs', 4), (${p.id}, 'weekly', '2020-01-06', 'packs', 4)`;
  await sql`insert into quest_claims (player_id, quest_id, period_start) values (${p.id}, 'd_packs2', '2020-01-01')`;
  await setWallet(p.id, { packs: 1 });
  await act(p, "open_pack", { edition: "E1" });
  assertEquals((await sql`select 1 from quest_progress where player_id = ${p.id} and period_start < '2021-01-01'`).length, 0);
  const quests = (await act(p, "quests_get")).result.quests;
  await sql`insert into quest_progress (player_id, period, period_start, metric, value) values (${p.id}, 'daily', ${quests.day}, ${quests.daily[0].metric}, ${quests.daily[0].target}) on conflict (player_id, period, period_start, metric) do update set value = excluded.value`;
  await act(p, "claim_quest", { id: quests.daily[0].id });
  assertEquals((await sql`select 1 from quest_claims where player_id = ${p.id} and period_start < '2021-01-01'`).length, 0);
});

dbTest("achievements: progress comes from stats and inventory, rewards pay once and grant titles", async () => {
  const p = await newPlayer("Ach");
  const list = (await act(p, "achievements_get")).result.achievements;
  // deno-lint-ignore no-explicit-any
  const byId = (l: any[], id: string) => l.find((a) => a.id === id);
  assertEquals([byId(list, "pk1").cur, byId(list, "pk1").ready], [0, false]);
  assertEquals((await act(p, "claim_achievement", { id: "pk1" })).error, "not_ready");

  await sql`update player_stats set packs_opened = 500 where player_id = ${p.id}`;
  const gems = (await wallet(p.id)).gems;
  const claimed = await act(p, "claim_achievement", { id: "pk500" });
  assert(claimed.ok, claimed.message);
  assertEquals([claimed.state.gems, claimed.result.title, claimed.state.cosmetics.owned["title:r_packs"]], [gems + 250, "Ouvreur compulsif", true]);
  assertEquals(byId(claimed.result.achievements, "pk500").done, true);
  assertEquals(byId(claimed.result.achievements, "pk1").ready, true);
  assertEquals((await act(p, "claim_achievement", { id: "pk500" })).error, "already");
  assertEquals((await act(p, "claim_achievement", { id: "zzz" })).error, "bad_request");
});

dbTest("cosmetics: buy with gems, equip only what you own, titles show on the public profile", async () => {
  const p = await newPlayer("Cosm");
  assertEquals((await act(p, "buy_cosmetic", { id: "title:r_packs" })).error, "bad_request");   // reward only
  assertEquals((await act(p, "buy_cosmetic", { id: "nothing" })).error, "bad_request");
  assertEquals((await act(p, "equip", { slot: "frame", id: "frame:gold" })).error, "not_owned");
  const bought = await act(p, "buy_cosmetic", { id: "frame:gold" });
  assertEquals([bought.state.gems, bought.state.cosmetics.owned["frame:gold"]], [40, true]);
  assertEquals((await act(p, "buy_cosmetic", { id: "frame:gold" })).error, "already");
  assertEquals((await act(p, "equip", { slot: "banner", id: "frame:gold" })).error, "not_owned");   // wrong slot
  assertEquals((await act(p, "equip", { slot: "hat" })).error, "bad_request");

  const equipped = await act(p, "equip", { slot: "frame", id: "frame:gold" });
  assertEquals(equipped.state.cosmetics.equipped, { frame: "frame:gold", cardback: null, banner: null, title: null });
  await act(p, "buy_cosmetic", { id: "title:apprenti" }).catch(() => null);
  await setWallet(p.id, { gems: 100 });
  await act(p, "buy_cosmetic", { id: "title:apprenti" });
  await act(p, "equip", { slot: "title", id: "title:apprenti" });
  const profile = (await act(p, "profile_get")).result.profile;
  assertEquals([profile.frame, profile.title], ["gold", "Apprenti collectionneur"]);
  const removed = await act(p, "equip", { slot: "frame" });
  assertEquals(removed.state.cosmetics.equipped.frame, null);
});

dbTest("monthly ranking: claiming last month's reward, the champion gets a title", async () => {
  const [a, b, c] = await Promise.all([newPlayer("Champ"), newPlayer("Second"), newPlayer("Nobody")]);
  const previous = monthStart(1), current = monthStart();
  await sql`delete from monthly_grading where month in (${previous}, ${current})`;   // the ranking is global: start clean
  await sql`insert into monthly_grading (month, player_id, graded, updated_at) values
    (${previous}, ${a.id}, 9, now()), (${previous}, ${b.id}, 4, now()), (${current}, ${c.id}, 1, now())`;

  const board = (await act(a, "monthly_board")).result;
  assertEquals(board.month, current.slice(0, 7));
  assertEquals(board.top.map((e: { username: string }) => e.username).length >= 1, true);
  assertEquals([board.claim.rank, board.claim.coins, board.claim.gems, board.claim.champ], [1, 500, 150, true]);
  assertEquals((await act(c, "claim_monthly")).error, "no_reward");

  const gems = (await wallet(a.id)).gems;
  const claimed = await act(a, "claim_monthly");
  assert(claimed.ok, claimed.message);
  assertEquals([claimed.result.rank, claimed.state.gems, claimed.result.champ], [1, gems + 150, true]);
  const title = `title:champ-${previous.slice(0, 7)}`;
  assertEquals([claimed.state.cosmetics.owned[title], claimed.state.cosmetics.labels[title]], [true, `Maître gradeur ${previous.slice(0, 7)}`]);
  assertEquals((await act(a, "claim_monthly")).error, "already");
  assertEquals((await act(a, "monthly_board")).result.claim, null);

  const second = await act(b, "claim_monthly");
  assertEquals([second.result.rank, second.result.champ, second.state.cosmetics.labels[title]], [2, false, undefined]);
  assertEquals((await act(a, "equip", { slot: "title", id: title })).ok, true);
});

dbTest("discord bonuses are paid once per account", async () => {
  const p = await newPlayer("Discord");
  const coins = (await wallet(p.id)).coins;
  const first = await act(p, "claim_discord_bonus");
  assertEquals([first.result.status, first.state.coins, first.state.discordBonus], ["ok", coins + 300, true]);
  assertEquals((await act(p, "claim_discord_bonus")).result.status, "already");
  const noDiscord = await act({ id: p.id, discordId: null, displayName: "x", avatarUrl: null }, "claim_discord_bonus");
  assertEquals(noDiscord.error, "error");
  // The server bonus needs the bot token; without it the claim is refused and nothing is paid
  const server = await act(p, "claim_server_bonus");
  assertEquals([server.ok, server.state.serverBonus], [false, false]);
});

dbTest("banner booster: costs coins, never gives a duplicate, shows its card, and is not for sale", async () => {
  await sql`insert into cards (id, name, rarity, edition) values ('901', 'Draw One', 'C', 'E1'), ('902', 'Draw Two', 'SEC', 'E1') on conflict do nothing`;
  await sql`update card_images set uploaded_at = now() where card_id in ('901', '902')`;
  await sql`insert into cosmetics (id, slot, origin) values ('banner:a901', 'banner', 'draw'), ('banner:a902', 'banner', 'draw') on conflict do nothing`;
  const p = await newPlayer("Draw");
  const [{ total }] = await sql<{ total: number }[]>`select count(*)::int as total from cosmetics where origin = 'draw'`;
  assertEquals((await act(p, "buy_cosmetic", { id: "banner:a901" })).error, "bad_request");
  assertEquals((await act(p, "equip", { slot: "banner", id: "banner:a901" })).error, "not_owned");
  await setWallet(p.id, { coins: 149 });
  assertEquals((await act(p, "draw_banner")).error, "no_coins");
  assertEquals((await wallet(p.id)).coins, 149);

  await setWallet(p.id, { coins: total * 150 + 100 });
  const won = new Set<string>();
  for (let n = 1; n <= total; n++) {
    const r = await act(p, "draw_banner");
    assert(r.ok, r.message);
    won.add(r.result.id);
    assertEquals([won.size, r.result.left, r.state.coins], [n, total - n, (total - n) * 150 + 100]);
    assert(r.state.cosmetics.owned[r.result.id]);
  }
  assertEquals((await act(p, "draw_banner")).error, "already");
  assertEquals((await wallet(p.id)).coins, 100);

  // The card was never found: its image still comes with every later request, but only for the owner of the banner
  const later = await act(p, "sync");
  assert(later.images["901"] && later.images["902"]);
  assertEquals((await act(await newPlayer("NoDraw"), "sync")).images["901"], undefined);
  assertEquals((await act(p, "equip", { slot: "banner", id: "banner:a901" })).state.cosmetics.equipped.banner, "banner:a901");
});

finishTests();
