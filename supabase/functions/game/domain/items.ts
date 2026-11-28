import { TRADE_MAX_ITEMS } from "../config/social.ts";
import type { CardCounts } from "./types.ts";

/** What a player asks to move (before it is checked against an inventory). Slabs are named by public uid. */
export interface ItemRequest {
  cards: CardCounts;
  slabUids: string[];
}

const MAX_COPIES = 30;

export function normalizeItemRequest(raw: unknown): ItemRequest {
  const input = (typeof raw === "object" && raw !== null ? raw : {}) as { cards?: unknown; slabs?: unknown };
  const cards: CardCounts = {};
  if (typeof input.cards === "object" && input.cards !== null) {
    for (const [id, qty] of Object.entries(input.cards)) {
      const n = Math.floor(Number(qty));
      if (n > 0 && n <= MAX_COPIES) cards[id] = n;
    }
  }
  const slabUids = Array.isArray(input.slabs) ? [...new Set(input.slabs.map(String))].slice(0, TRADE_MAX_ITEMS) : [];
  return { cards, slabUids };
}

export const countCards = (cards: CardCounts): number => Object.values(cards).reduce((sum, qty) => sum + qty, 0);
export const countItems = (request: ItemRequest): number => countCards(request.cards) + request.slabUids.length;
