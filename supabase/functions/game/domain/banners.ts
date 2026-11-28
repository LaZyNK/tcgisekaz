/**
 * The card whose image a banner shows: banner `a101` shows card `101`. Null for the plain banners.
 * `banner` is the cosmetic id without its slot (`banner:a101`), as the profile views expose it.
 */
export function bannerCardId(banner: string | null | undefined): string | null {
  return /^a(\d{3})$/.exec(banner ?? "")?.[1] ?? null;
}
