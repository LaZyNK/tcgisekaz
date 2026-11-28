import { PIXEL_LEVELS, ZOOM_LEVELS, ZOOM_POSITIONS } from "../config/minigames.ts";

/**
 * A Pixel / Zoom picture of a card. The browser only ever receives one of these, never the full image, so playing
 * a round does not reveal a card the player has not discovered.
 */
export type Crop =
  | { mode: "pixel"; cells: number }
  | { mode: "zoom"; fraction: number; x: number; y: number };

/** The key under which the crop of a card is stored (`card_crops.variant`). */
export const cropVariant = (crop: Crop): string =>
  crop.mode === "pixel" ? `pixel:${crop.cells}` : `zoom:${crop.fraction}:${crop.x}:${crop.y}`;

/** Every crop the game can ask for, i.e. what has to be rendered for each card. */
export function allCrops(): Crop[] {
  const pixel = PIXEL_LEVELS.map((l): Crop => ({ mode: "pixel", cells: l.cells }));
  const zoom = ZOOM_LEVELS.flatMap((l) =>
    ZOOM_POSITIONS.flatMap((x) => ZOOM_POSITIONS.map((y): Crop => ({ mode: "zoom", fraction: l.fraction, x, y }))));
  return [...pixel, ...zoom];
}
