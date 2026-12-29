import { TRAINING_DECK_CARDS } from "../config/training.ts";
import type { ActionHandler } from "../core/context.ts";

/** Shows the player the cards of the structure decks (their images come with the response). Never a secret card. */
export const trainingDecks: ActionHandler = ({ cards, reveal }) => {
  const shown = TRAINING_DECK_CARDS.filter((id) => { const card = cards.byId.get(id); return !!card && card.rarity !== "SEC"; });
  reveal(shown);
  return Promise.resolve({ cards: shown });
};
