import {
  CARD_BACKGROUND_PATTERN, CARD_EDITIONS, CARD_EMOJI_PATTERN, CARD_ID_PATTERN, CARD_NAME_PATTERN, ISEKAZ_SERIES,
} from "../config/catalog.ts";
import { ISEKAZ_EDITION } from "../config/packs.ts";
import { type Rarity, RARITIES } from "./enums.ts";
import { text } from "../utils/validation.ts";

/** A card as the catalog stores it. */
export interface CardFields {
  id: string;
  name: string;
  rarity: Rarity;
  edition: string;
  series: string | null;
  handmade: boolean;
  emoji: string;
  bg: string;
}

/**
 * Reads a card from an untrusted body (every field is given: a card is saved whole). The series follows from the edition,
 * as it does for every card that exists: the Isekaz edition is the Isekaz series, and only it has handmade cards.
 */
export function parseCard(body: Record<string, unknown>): { card: CardFields } | { error: string } {
  const id = text(body.id).trim();
  if (!CARD_ID_PATTERN.test(id)) return { error: "Identifiant invalide : 3 chiffres (par exemple 106)." };
  const name = text(body.name).trim();
  if (!CARD_NAME_PATTERN.test(name)) return { error: "Nom invalide : 60 caractères au plus, lettres, chiffres et ' . , : ! ? & ( ) -" };
  const rarity = text(body.rarity) as Rarity;
  if (!RARITIES.includes(rarity)) return { error: "Rareté inconnue." };
  const edition = text(body.edition);
  if (!(CARD_EDITIONS as readonly string[]).includes(edition)) return { error: "Édition inconnue." };
  const handmade = !!body.handmade;
  if (handmade && edition !== ISEKAZ_EDITION) return { error: "Seules les cartes de l'édition Isekaz peuvent être faites main." };
  const emoji = text(body.emoji).trim();
  if (!CARD_EMOJI_PATTERN.test(emoji)) return { error: "Emoji invalide : un seul emoji (ou une suite d'emojis collés)." };
  const bg = text(body.bg).trim().toLowerCase();
  if (!CARD_BACKGROUND_PATTERN.test(bg)) return { error: "Dégradé invalide : linear-gradient(135deg, #rrggbb, #rrggbb)." };
  return { card: { id, name, rarity, edition, series: edition === ISEKAZ_EDITION ? ISEKAZ_SERIES : null, handmade, emoji, bg } };
}
