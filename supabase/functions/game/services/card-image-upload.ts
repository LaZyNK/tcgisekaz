import {
  CARD_CROP_MAX_BYTES, CARD_CROPS_BUCKET, CARD_FILE_PATTERN, CARD_IMAGE_MAX_BYTES, CARD_IMAGE_SIZE, CARD_IMAGES_BUCKET,
} from "../config/images.ts";
import { ZOOM_CROP_PIXELS } from "../config/minigames.ts";
import { describeFile, signUpload } from "../core/storage.ts";
import { fail } from "../core/errors.ts";
import { allCrops, cropVariant } from "../domain/crops.ts";
import type { CropFile } from "../repositories/card-images.ts";

/**
 * What the browser needs to upload the art of a card: where to put the image, and which crops to render and where to put
 * each. Every file gets a new random name (a replaced image must not keep the URL browsers cached for a year), and a
 * signed token that lets the browser create that one file, nothing else.
 */
export async function planUpload() {
  const newName = () => `${crypto.randomUUID()}.webp`;
  const crops = allCrops().map((crop) => ({ variant: cropVariant(crop), crop, bucket: CARD_CROPS_BUCKET, path: newName() }));
  const image = { bucket: CARD_IMAGES_BUCKET, path: newName() };
  const [imageToken, ...cropTokens] = await Promise.all([image, ...crops].map((f) => signUpload(f.bucket, f.path)));
  return {
    imageSize: CARD_IMAGE_SIZE,
    cropSize: ZOOM_CROP_PIXELS,
    image: { ...image, token: imageToken },
    crops: crops.map((c, i) => ({ ...c, token: cropTokens[i] })),
  };
}

export interface UploadedFiles {
  image: string;
  crops: CropFile[];
}

const invalid = (): never => fail("bad_request", "Fichiers d'illustration invalides.");

/** Reads what the browser says it uploaded (untrusted): the image, and exactly one crop for each variant the game needs. */
export function parseUploaded(body: Record<string, unknown>): UploadedFiles {
  const image = typeof body.image === "string" ? body.image : invalid();
  if (!Array.isArray(body.crops)) invalid();
  const crops = (body.crops as unknown[]).map((c): CropFile => {
    const entry = c as { variant?: unknown; path?: unknown };
    if (typeof entry?.variant !== "string" || typeof entry.path !== "string") invalid();
    return { variant: entry.variant as string, path: entry.path as string };
  });
  const expected = allCrops().map(cropVariant);
  const paths = [image, ...crops.map((c) => c.path)];
  const complete = crops.length === expected.length && expected.every((v) => crops.some((c) => c.variant === v));
  if (!complete || !paths.every((p) => CARD_FILE_PATTERN.test(p)) || new Set(paths).size !== paths.length) invalid();
  return { image, crops };
}

/** Every file is really in Storage, as a WebP of a plausible size. The buckets enforce their own limits; this catches a missed upload. */
export async function checkStored({ image, crops }: UploadedFiles): Promise<void> {
  const files = [
    { bucket: CARD_IMAGES_BUCKET, path: image, max: CARD_IMAGE_MAX_BYTES, what: "l'illustration" },
    ...crops.map((c) => ({ bucket: CARD_CROPS_BUCKET, path: c.path, max: CARD_CROP_MAX_BYTES, what: `l'extrait ${c.variant}` })),
  ];
  const found = await Promise.all(files.map((f) => describeFile(f.bucket, f.path)));
  files.forEach((f, i) => {
    const stored = found[i];
    if (!stored) fail("bad_request", `Fichier absent : ${f.what}. Recommence l'envoi.`);
    else if (stored.contentType !== "image/webp" || stored.size < 1 || stored.size > f.max) fail("bad_request", `Fichier refusé : ${f.what} (WebP de ${f.max / 1024} ko au plus).`);
  });
}
