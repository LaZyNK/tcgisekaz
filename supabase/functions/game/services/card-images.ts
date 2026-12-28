import type { Db } from "../core/db.ts";
import { bannerCardId } from "../domain/banners.ts";
import { imageUrls } from "../repositories/card-images.ts";
import { loadCosmetics } from "../repositories/cosmetics.ts";

/**
 * The images the browser may display after a request: the cards the player holds (their banners included), the cards the action showed them
 * (market, trades, profiles: `revealed`) and the banners sold in the shop, which are previewed to everyone.
 */
export async function visibleImages(db: Db, playerId: string, revealed: Iterable<string>): Promise<Record<string, string>> {
  const shopBanners = [...(await loadCosmetics(db)).values()]
    .filter((c) => c.slot === "banner" && c.origin === "shop")
    .map((c) => bannerCardId(c.id.split(":")[1]));
  return imageUrls(db, playerId, [...revealed, ...shopBanners.filter((id): id is string => id !== null)]);
}
