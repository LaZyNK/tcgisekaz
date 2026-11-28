import type { Db } from "../core/db.ts";
import { fail } from "../core/errors.ts";
import type { ItemRequest } from "../domain/items.ts";
import type { CardCatalog, Holdings } from "../domain/types.ts";
import { addCards, getQuantities, removeCards } from "../repositories/collection.ts";
import { countOwned, findOwnedByUids, transfer } from "../repositories/slabs.ts";

export type Owner = "me" | "them";

const MESSAGES = {
  me: {
    copies: (name: string) => `Il te manque des exemplaires de « ${name} ».`,
    slab: "Une carte gradée de l'échange n'est plus disponible.",
  },
  them: {
    copies: (name: string) => `Ce joueur n'a pas assez d'exemplaires de « ${name} ».`,
    slab: "Une carte gradée demandée n'est plus disponible chez ce joueur.",
  },
};

/** Checks that `playerId` holds everything in the request and resolves it into holdings (nothing moves yet). */
export async function resolveHoldings(db: Db, playerId: string, request: ItemRequest, cards: CardCatalog, owner: Owner): Promise<Holdings> {
  const ids = Object.keys(request.cards);
  const owned = await getQuantities(db, playerId, ids);
  for (const id of ids) {
    const card = cards.byId.get(id);
    if (!card) fail("bad_card", "Carte inconnue.");
    if ((owned[id] ?? 0) < request.cards[id]) fail("missing", MESSAGES[owner].copies(card.name));
  }
  const slabs = await findOwnedByUids(db, playerId, request.slabUids);
  if (slabs.length !== request.slabUids.length) fail("missing", MESSAGES[owner].slab);
  return { cards: request.cards, slabIds: slabs.map((s) => s.id) };
}

/** Fails with a readable message when the player no longer holds everything (e.g. a trade accepted later). */
export async function ensureHeld(db: Db, playerId: string, items: Holdings, cards: CardCatalog): Promise<void> {
  const ids = Object.keys(items.cards);
  const owned = await getQuantities(db, playerId, ids);
  for (const id of ids) {
    if ((owned[id] ?? 0) < items.cards[id]) fail("missing", MESSAGES.me.copies(cards.byId.get(id)?.name ?? id));
  }
  if ((await countOwned(db, playerId, items.slabIds)) !== items.slabIds.length) fail("missing", MESSAGES.me.slab);
}

/** Takes the holdings out of the player's inventory (cards are removed, slabs go to escrow). */
export async function withdraw(db: Db, playerId: string, items: Holdings): Promise<void> {
  const cardsTaken = await removeCards(db, playerId, items.cards);
  const slabsTaken = await transfer(db, items.slabIds, playerId, null);
  if (!cardsTaken || !slabsTaken) fail("missing", "Des cartes ne sont plus disponibles.");
}

/** Puts the holdings into the player's inventory (slabs come from escrow). */
export async function deposit(db: Db, playerId: string, items: Holdings): Promise<void> {
  await addCards(db, playerId, items.cards);
  if (!(await transfer(db, items.slabIds, null, playerId))) throw new Error("deposit: a slab is not in escrow");
}
