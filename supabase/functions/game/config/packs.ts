export const CLASSIC_PACK_REGULAR_CARDS = 4;   // plus one guaranteed rare slot
export const MAX_PACKS_PER_OPENING = 10;

// Opening several boosters at once is luckier: the drop weight of the rarities below is multiplied (the handmade chance
// of an Isekaz booster too). From the biggest opening down; one booster at a time has no bonus.
export const LUCKY_RARITIES: readonly string[] = ["UR", "SEC", "VAR"];
export const PACK_LUCK: readonly { from: number; multiplier: number }[] = [{ from: 10, multiplier: 2 }, { from: 5, multiplier: 1.5 }];
export const luckFor = (count: number): number => PACK_LUCK.find((l) => count >= l.from)?.multiplier ?? 1;

// The Isekaz series is bought with gems: 9 classic cards + 1 card of the series
export const ISEKAZ_EDITION = "E4";
export const CHIBI_EDITION = "E5";
/** The editions the 9 classic cards of an Isekaz booster come from (not the Chibi edition, E5, sold on its own). */
export const ISEKAZ_CLASSIC_EDITIONS: readonly string[] = ["E1", "E2", "E3"];
export const ISEKAZ_PACK_GEM_COST = 50;
export const ISEKAZ_PACK_SIZE = 10;
export const ISEKAZ_HANDMADE_CHANCE = 0.03;
export const ISEKAZ_DISCOVERY_GEMS = 5;   // on top of the rarity discovery gems
