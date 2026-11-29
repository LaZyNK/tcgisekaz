// Supabase Storage buckets holding the card images (created by the card_images migration)
export const CARD_IMAGES_BUCKET = "card-images";
export const CARD_CROPS_BUCKET = "card-crops";

/** The art of a card is a square of this many pixels. */
export const CARD_IMAGE_SIZE = 512;
/** The limits of the two buckets (see the card_images migration): the function checks them, Storage enforces them. */
export const CARD_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const CARD_CROP_MAX_BYTES = 512 * 1024;
/** Every file is named with a random UUID, so that an image cannot be found from its card. */
export const CARD_FILE_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;
