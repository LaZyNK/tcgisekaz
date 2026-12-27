import { CLASSIC_PACK_REGULAR_CARDS, ISEKAZ_HANDMADE_CHANCE, ISEKAZ_PACK_SIZE } from "../config/packs.ts";
import { EDITION_DROP_WEIGHTS, RARE_SLOT_RARITIES, RARITY_RULES } from "../config/rarity.ts";
import { pick, rnd } from "../utils/random.ts";
import type { Card } from "./types.ts";

export function dropWeight(card: Card): number {
  return EDITION_DROP_WEIGHTS[card.edition]?.[card.rarity] ?? RARITY_RULES[card.rarity].dropWeight;
}

/** Draws one card, weighted by rarity. */
export function rollCard(pool: readonly Card[]): Card {
  const total = pool.reduce((sum, c) => sum + dropWeight(c), 0);
  let r = rnd() * total;
  for (const card of pool) {
    const weight = dropWeight(card);
    if (r < weight) return card;
    r -= weight;
  }
  return pool[0];
}

/** Regular cards plus one guaranteed rare-or-better. */
export function drawClassicPack(edition: readonly Card[]): Card[] {
  const rares = edition.filter((c) => RARE_SLOT_RARITIES.includes(c.rarity));
  const pulled = Array.from({ length: CLASSIC_PACK_REGULAR_CARDS }, () => rollCard(edition));
  pulled.push(rollCard(rares.length ? rares : edition));
  return pulled;
}

/** Classic cards, topped by one card of the Isekaz series (rarely a handmade one). */
export function drawIsekazPack(classic: readonly Card[], series: readonly Card[]): Card[] {
  const handmade = series.filter((c) => c.handmade);
  const regular = series.filter((c) => !c.handmade);
  const pulled = Array.from({ length: ISEKAZ_PACK_SIZE - 1 }, () => rollCard(classic));
  pulled.push(pick(rnd() < ISEKAZ_HANDMADE_CHANCE && handmade.length ? handmade : regular));
  return pulled;
}
