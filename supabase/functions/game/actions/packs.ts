import {
  DAILY_BASE_COINS, DAILY_GEMS, DAILY_STREAK_MAX_STEPS, DAILY_STREAK_STEP_COINS, FREE_PACK_INTERVAL_MS,
  PACK_COST_COINS, SKIP_TIMER_COST_GEMS,
} from "../config/economy.ts";
import {
  ISEKAZ_CLASSIC_EDITIONS, ISEKAZ_DISCOVERY_GEMS, ISEKAZ_EDITION, ISEKAZ_PACK_GEM_COST, luckFor, MAX_PACKS_PER_OPENING,
} from "../config/packs.ts";
import { RARITY_RULES } from "../config/rarity.ts";
import type { ActionHandler } from "../core/context.ts";
import { fail } from "../core/errors.ts";
import { drawClassicPack, drawIsekazPack } from "../domain/packs.ts";
import type { Card, CardCounts } from "../domain/types.ts";
import { addCards, ownedCardIds } from "../repositories/collection.ts";
import { incrementStats } from "../repositories/stats.ts";
import { trackQuest } from "../services/quests.ts";
import { parisDay } from "../utils/dates.ts";
import { clampInt, text } from "../utils/validation.ts";

export const buyPack: ActionHandler = ({ player }) => {
  if (player.coins < PACK_COST_COINS) fail("no_coins", "Pas assez de pièces !");
  player.coins -= PACK_COST_COINS;
  player.packs += 1;
  return Promise.resolve({});
};

export const freePack: ActionHandler = ({ player }) => {
  const now = Date.now();
  if (now < player.nextFreePackAt.getTime()) return Promise.resolve({ granted: false });
  player.packs += 1;
  player.nextFreePackAt = new Date(now + FREE_PACK_INTERVAL_MS);
  return Promise.resolve({ granted: true });
};

export const skipTimer: ActionHandler = ({ player }) => {
  if (player.gems < SKIP_TIMER_COST_GEMS) fail("no_gems", "Pas assez de gemmes !");
  player.gems -= SKIP_TIMER_COST_GEMS;
  player.packs += 1;
  player.nextFreePackAt = new Date(Date.now() + FREE_PACK_INTERVAL_MS);
  return Promise.resolve({});
};

export const claimDaily: ActionHandler = async ({ db, player }) => {
  const today = parisDay();
  if (player.lastDailyOn === today) fail("daily_taken", "Bonus déjà récupéré aujourd'hui, reviens demain !");
  const streak = player.lastDailyOn === parisDay(-1) ? player.dailyStreak + 1 : 1;
  const coins = DAILY_BASE_COINS + DAILY_STREAK_STEP_COINS * Math.min(streak - 1, DAILY_STREAK_MAX_STEPS);
  player.coins += coins;
  player.gems += DAILY_GEMS;
  player.lastDailyOn = today;
  player.dailyStreak = streak;
  await trackQuest(db, player.id, "daily");
  return { gain: coins, gems: DAILY_GEMS, streak };
};

/** Opens `count` boosters of an edition. Isekaz boosters cost gems, the others consume boosters (or coins with autoBuy). */
export const openPack: ActionHandler = async ({ db, player, cards, body }) => {
  const edition = text(body.edition) || "E1";
  const count = clampInt(body.count, 1, MAX_PACKS_PER_OPENING, 1);
  const autoBuy = !!body.autoBuy;
  const luck = luckFor(count);
  const pulled: Card[] = [];
  let bought = 0;

  if (edition === ISEKAZ_EDITION) {
    const cost = ISEKAZ_PACK_GEM_COST * count;
    if (player.gems < cost) {
      fail("no_gems", `Il faut 💎 ${cost} pour ouvrir ${count > 1 ? count + " boosters Isekaz" : "un booster Isekaz"}.`);
    }
    player.gems -= cost;
    const series = cards.list.filter((c) => c.edition === ISEKAZ_EDITION);
    const classic = cards.list.filter((c) => ISEKAZ_CLASSIC_EDITIONS.includes(c.edition));
    for (let n = 0; n < count; n++) pulled.push(...drawIsekazPack(classic, series, luck));
  } else {
    const pool = cards.list.filter((c) => c.edition === edition);
    if (!pool.length) fail("bad_request", "Édition inconnue.");
    const missing = Math.max(0, count - player.packs);
    if (missing > 0) {
      if (!autoBuy) fail("no_pack", "Aucun booster disponible ! Achètes-en un ou attends le timer.");
      if (player.coins < missing * PACK_COST_COINS) fail("no_coins", "Pas assez de pièces pour acheter les boosters manquants.");
      player.coins -= missing * PACK_COST_COINS;
      player.packs += missing;
      bought = missing;
    }
    player.packs -= count;
    for (let n = 0; n < count; n++) pulled.push(...drawClassicPack(pool, luck));
  }

  // Discovery bonuses: the first copy of a card ever obtained (as a normal card or a slab) pays extra
  const known = await ownedCardIds(db, player.id);
  const bonuses: { id: string; coins: number; gems: number }[] = [];
  const received: CardCounts = {};
  for (const card of pulled) {
    if (!known.has(card.id)) {
      const rules = RARITY_RULES[card.rarity];
      bonuses.push({
        id: card.id, coins: rules.discoveryCoins,
        gems: rules.discoveryGems + (card.edition === ISEKAZ_EDITION ? ISEKAZ_DISCOVERY_GEMS : 0),
      });
      known.add(card.id);
    }
    received[card.id] = (received[card.id] ?? 0) + 1;
  }
  const discovery = bonuses.reduce((sum, b) => sum + b.coins, 0);
  const discoveryGems = bonuses.reduce((sum, b) => sum + b.gems, 0);
  player.coins += discovery;
  player.gems += discoveryGems;

  await addCards(db, player.id, received);
  await incrementStats(db, player.id, { packsOpened: count, discoveries: bonuses.length });
  await trackQuest(db, player.id, "packs", count);
  await trackQuest(db, player.id, "discoveries", bonuses.length);
  return { cards: pulled.map((c) => c.id), discovery, discoveryGems, bonuses, count, bought, luck };
};
