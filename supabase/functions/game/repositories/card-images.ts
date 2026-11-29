import { CARD_CROPS_BUCKET, CARD_IMAGES_BUCKET } from "../config/images.ts";
import type { Db } from "../core/db.ts";
import { publicUrl } from "../core/storage.ts";

/**
 * URLs of the images of `cardIds` plus every card the player holds (as a normal copy or a slab), by card id.
 * The file names are random and only reachable through this function: a card whose image is not returned here
 * cannot be found by guessing. A card whose file is not uploaded yet (`uploaded_at`) has no URL: the browser draws its
 * placeholder instead of a broken image.
 */
export async function imageUrls(db: Db, playerId: string, cardIds: string[]): Promise<Record<string, string>> {
  const rows = await db<{ cardId: string; path: string }[]>`
    select card_id, path from card_images
    where uploaded_at is not null
      and (card_id = any(${cardIds}::text[])
           or card_id in (select card_id from player_cards where player_id = ${playerId}
                          union select card_id from slabs where owner_id = ${playerId}))`;
  return Object.fromEntries(rows.map((r) => [r.cardId, publicUrl(CARD_IMAGES_BUCKET, r.path)]));
}

/** The pre-rendered crop of each card for one Pixel / Zoom variant (cards without one are left out). */
export async function cropUrls(db: Db, variant: string): Promise<Map<string, string>> {
  const rows = await db<{ cardId: string; path: string }[]>`select card_id, path from card_crops where variant = ${variant}`;
  return new Map(rows.map((r) => [r.cardId, publicUrl(CARD_CROPS_BUCKET, r.path)]));
}
