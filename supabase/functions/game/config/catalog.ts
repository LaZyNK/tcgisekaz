// What a card of the catalog may look like. The browser draws cards with these values (emoji and gradient when it has
// no image), and some of them end up in HTML it builds, so the patterns are strict on purpose.

/** The editions the browser has pack art for (`EDITIONS` in cards.js): a new edition needs art, not just a row. */
export const CARD_EDITIONS = ["E1", "E2", "E3", "E4", "E5"] as const;
export const ISEKAZ_SERIES = "ISEKAZ";

/** Three digits: banners name the card they show by its id (`banner:a101` shows card 101). */
export const CARD_ID_PATTERN = /^\d{3}$/;
export const CARD_NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} '’.,:!?&()\-]{0,59}$/u;
export const CARD_EMOJI_PATTERN = /^\p{Extended_Pictographic}[\p{Extended_Pictographic}‍️\u{1F3FB}-\u{1F3FF}]{0,15}$/u;
export const CARD_BACKGROUND_PATTERN = /^linear-gradient\(135deg, #[0-9a-f]{6}, #[0-9a-f]{6}\)$/;
