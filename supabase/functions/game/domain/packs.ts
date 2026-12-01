import { CLASSIC_PACK_REGULAR_CARDS, ISEKAZ_HANDMADE_CHANCE, ISEKAZ_PACK_SIZE, LUCKY_RARITIES } from "../config/packs.ts";
import { RARE_SLOT_RARITIES, RARITY_RULES } from "../config/rarity.ts";
import { pick, rnd } from "../utils/random.ts";
import type { Card } from "./types.ts";

/** The drop weight of a card: the lucky rarities count `luck` times (see PACK_LUCK). */
const weightOf = (card: Card, luck: number) => RARITY_RULES[card.rarity].dropWeight * (LUCKY_RARITIES.includes(card.rarity) ? luck : 1);

/** Draws one card, weighted by rarity. */
export function rollCard(pool: readonly Card[], luck = 1): Card {
  const total = pool.reduce((sum, c) => sum + weightOf(c, luck), 0);
  let r = rnd() * total;
  for (const card of pool) {
    const weight = weightOf(card, luck);
    if (r < weight) return card;
    r -= weight;
  }
  return pool[0];
}

/** Regular cards plus one guaranteed rare-or-better. */
export function drawClassicPack(edition: readonly Card[], luck = 1): Card[] {
  const rares = edition.filter((c) => RARE_SLOT_RARITIES.includes(c.rarity));
  const pulled = Array.from({ length: CLASSIC_PACK_REGULAR_CARDS }, () => rollCard(edition, luck));
  pulled.push(rollCard(rares.length ? rares : edition, luck));
  return pulled;
}

/** Classic cards, topped by one card of the Isekaz series (rarely a handmade one). */
export function drawIsekazPack(classic: readonly Card[], series: readonly Card[], luck = 1): Card[] {
  const handmade = series.filter((c) => c.handmade);
  const regular = series.filter((c) => !c.handmade);
  const pulled = Array.from({ length: ISEKAZ_PACK_SIZE - 1 }, () => rollCard(classic, luck));
  pulled.push(pick(rnd() < ISEKAZ_HANDMADE_CHANCE * luck && handmade.length ? handmade : regular));
  return pulled;
}
