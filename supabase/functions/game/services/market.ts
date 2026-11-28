import { MARKET_TAX } from "../config/social.ts";
import type { Holdings } from "../domain/types.ts";
import type { Listing } from "../repositories/listings.ts";

/** What a listing holds in escrow: one copy of a normal card, or one slab. */
export const listingHoldings = (l: Listing): Holdings =>
  l.slab ? { cards: {}, slabIds: [l.slab.id] } : { cards: { [l.cardId]: 1 }, slabIds: [] };

export const listingView = (l: Listing) => ({
  id: l.id,
  seller: l.sellerName,
  kind: l.slab ? "slab" : "card",
  cardId: l.cardId,
  price: l.price,
  slab: l.slab ? { grade: l.slab.grade, isBlackLabel: l.slab.isBlackLabel, subgrades: l.slab.subgrades } : undefined,
  created_at: l.createdAt,
});

export const saleProceeds = (price: number): number => Math.floor(price * (1 - MARKET_TAX));
