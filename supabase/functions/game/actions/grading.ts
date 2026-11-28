import { GRADES } from "../config/grading.ts";
import { RARITY_RULES } from "../config/rarity.ts";
import type { ActionHandler } from "../core/context.ts";
import { fail } from "../core/errors.ts";
import { rollSlab } from "../domain/grading.ts";
import { duplicateSlabs, slabRecycleValue, slabView } from "../domain/slabs.ts";
import type { Slab } from "../domain/types.ts";
import { getCollection, getQuantities, removeCards } from "../repositories/collection.ts";
import { addGraded } from "../repositories/monthly.ts";
import { createSlabs, gradesOfCard, listOwned, retire } from "../repositories/slabs.ts";
import { incrementStats } from "../repositories/stats.ts";
import { trackQuest } from "../services/quests.ts";
import { monthStart } from "../utils/dates.ts";
import { text, toInt } from "../utils/validation.ts";

export const grade: ActionHandler = async ({ db, player, cards, body }) => {
  const cardId = text(body.cardId);
  const card = cards.byId.get(cardId);
  const copies = (await getQuantities(db, player.id, [cardId]))[cardId] ?? 0;
  if (!card || copies < 1) fail("bad_card", "Sélectionne une carte valide.");
  const cost = RARITY_RULES[card.rarity].gradingCost;
  if (player.coins < cost) fail("no_coins", `Il faut ${cost} pièces pour grader cette carte.`);

  const gradesBefore = await gradesOfCard(db, player.id, cardId);
  player.coins -= cost;
  await removeCards(db, player.id, { [cardId]: 1 });
  const [slab] = await createSlabs(db, player.id, [rollSlab(cardId)]);
  await incrementStats(db, player.id, { cardsGraded: 1 });
  await trackQuest(db, player.id, "grades");
  await addGraded(db, monthStart(), player.id, 1);

  return {
    slab: slabView(slab),
    isNew: !gradesBefore.has(slab.grade),
    allGrades: new Set([...gradesBefore, slab.grade]).size === GRADES.length,
    hasNormal: copies - 1 > 0,
  };
};

/**
 * Recycles duplicates into coins. `kind`:
 * "normal" (copies of one card), "all_normal" (every normal duplicate), "slabs" (duplicate slabs, optionally
 * of one card / grade) or "card_all" (every duplicate of one card).
 * One copy of each card and the best slab of each card + grade are always kept.
 */
export const recycle: ActionHandler = async ({ db, player, cards, body }) => {
  const kind = text(body.kind);
  let gain = 0;
  let count = 0;

  const recycleNormalDuplicates = async (counts: Record<string, number>) => {
    const surplus: Record<string, number> = {};
    for (const [id, qty] of Object.entries(counts)) {
      const card = cards.byId.get(id);
      if (!card || qty < 2) continue;
      surplus[id] = qty - 1;
      gain += (qty - 1) * RARITY_RULES[card.rarity].recycleValue;
      count += qty - 1;
    }
    await removeCards(db, player.id, surplus);
  };
  const recycleSlabs = async (slabs: Slab[]) => {
    gain += slabs.reduce((sum, s) => sum + slabRecycleValue(s, cards.byId.get(s.cardId)), 0);
    count += slabs.length;
    await retire(db, slabs.map((s) => s.id));
  };

  if (kind === "normal") {
    const id = text(body.cardId);
    const card = cards.byId.get(id);
    if (!card) fail("bad_card", "Carte inconnue.");
    const have = (await getQuantities(db, player.id, [id]))[id] ?? 0;
    let n = Math.max(1, toInt(body.count, 1));
    if (body.dupsOnly) n = Math.min(n, have - 1);   // from the card sheet: always keep one copy
    if (n <= 0) fail("no_dup", "Aucun doublon à recycler !");
    if (n > have) fail("bad_card", "Tu n'as pas assez d'exemplaires.");
    await removeCards(db, player.id, { [id]: n });
    gain = n * RARITY_RULES[card.rarity].recycleValue;
    count = n;
  } else if (kind === "all_normal") {
    await recycleNormalDuplicates(await getCollection(db, player.id));
  } else if (kind === "slabs") {
    let duplicates = duplicateSlabs(await listOwned(db, player.id));
    if (body.cardId) duplicates = duplicates.filter((s) => s.cardId === text(body.cardId));
    if (body.grade !== undefined && body.grade !== null) duplicates = duplicates.filter((s) => s.grade === Number(body.grade));
    await recycleSlabs(duplicates);
  } else if (kind === "card_all") {
    const id = text(body.cardId);
    if (!cards.byId.has(id)) fail("bad_card", "Carte inconnue.");
    await recycleNormalDuplicates(await getQuantities(db, player.id, [id]));
    await recycleSlabs(duplicateSlabs(await listOwned(db, player.id)).filter((s) => s.cardId === id));
  } else {
    fail("bad_request", "Type de recyclage inconnu.");
  }

  if (!count) fail("no_dup", kind === "slabs" ? "Aucun doublon gradé à recycler !" : "Aucun doublon à recycler !");
  player.coins += gain;
  await incrementStats(db, player.id, { cardsRecycled: count });
  await trackQuest(db, player.id, "recycled", count);
  return { gain, count };
};
