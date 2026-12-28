import { CARD_CROPS_BUCKET, CARD_IMAGES_BUCKET } from "../config/images.ts";
import type { Db } from "../core/db.ts";
import { publicUrl } from "../core/storage.ts";

/**
 * URLs of the images of `cardIds` plus every card the player holds (as a normal copy, a slab or a banner), by card id.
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
                          union select card_id from slabs where owner_id = ${playerId}
                          union select substring(cosmetic_id from '^banner:a(\\d{3})$') from player_cosmetics
                                where player_id = ${playerId} and cosmetic_id like 'banner:a%'))`;
  return Object.fromEntries(rows.map((r) => [r.cardId, publicUrl(CARD_IMAGES_BUCKET, r.path)]));
}

/** The pre-rendered crop of each card for one Pixel / Zoom variant (cards without one are left out). */
export async function cropUrls(db: Db, variant: string): Promise<Map<string, string>> {
  const rows = await db<{ cardId: string; path: string }[]>`select card_id, path from card_crops where variant = ${variant}`;
  return new Map(rows.map((r) => [r.cardId, publicUrl(CARD_CROPS_BUCKET, r.path)]));
}

export interface CropFile {
  variant: string;
  path: string;
}

/**
 * Points a card at newly uploaded files: its image and the whole set of its crops, replacing the previous ones. The old
 * files are left in Storage (browsers keep them for a year, and removing a file before the transaction commits could
 * leave the card pointing at nothing). False when there is no such card (every card has a row, made by a trigger).
 */
export async function replaceImage(db: Db, cardId: string, imagePath: string, crops: CropFile[]): Promise<boolean> {
  const updated = await db`update card_images set path = ${imagePath}, uploaded_at = now() where card_id = ${cardId} returning 1`;
  if (!updated.length) return false;
  await db`delete from card_crops where card_id = ${cardId}`;
  await db`
    insert into card_crops (card_id, variant, path)
    select ${cardId}, t.variant, t.path from unnest(${crops.map((c) => c.variant)}::text[], ${crops.map((c) => c.path)}::text[]) as t(variant, path)`;
  return true;
}
