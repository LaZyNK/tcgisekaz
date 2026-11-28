import { MARKET_TAX } from "../config/social.ts";
import type { NotificationKind } from "./enums.ts";
import type { CardCatalog } from "./types.ts";

export interface NotificationRecord {
  kind: NotificationKind;
  counterpartName: string | null;
  cardId: string | null;
  amount: number | null;
}

/** The message shown to the player (in French, like the rest of the game). */
export function renderNotification(n: NotificationRecord, cards: CardCatalog): string {
  const who = n.counterpartName ?? "Un joueur";
  switch (n.kind) {
    case "trade_accepted":
      return `${who} a accepté ton échange !`;
    case "trade_declined":
      return `${who} a refusé ton échange (tes cartes te sont rendues).`;
    case "listing_sold": {
      const card = n.cardId ? cards.byId.get(n.cardId)?.name : undefined;
      return `${who} t'a acheté « ${card ?? "une carte"} » : +🪙 ${n.amount} (taxe ${MARKET_TAX * 100} % déduite).`;
    }
  }
}
