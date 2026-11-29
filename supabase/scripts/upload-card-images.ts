// Uploads the card images to Supabase Storage and renders the Pixel / Zoom crops of every card.
//
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... SUPABASE_DB_URL=... \
//     deno run --allow-env --allow-net --allow-read upload-card-images.ts <image-folder>
//
// <image-folder> holds one `<card id>.webp` per card (512 × 512; an animated one is fine). The file name of each card in Storage is the random
// one assigned by the card_images migration, so an image is not reachable from its card id. Safe to run again: images
// already in the bucket and crops already rendered are skipped. To replace the image of a card, give it a new file
// name first (the old one may stay cached by browsers for a year):
//   delete from card_crops where card_id = '012';
//   update card_images set path = gen_random_uuid()::text || '.webp', uploaded_at = null where card_id = '012';
import { createClient } from "@supabase/supabase-js";
import { decode, encode } from "@jsquash/webp";
import postgres from "postgres";
import { CARD_CROPS_BUCKET, CARD_IMAGES_BUCKET } from "../functions/game/config/images.ts";
import { ZOOM_CROP_PIXELS } from "../functions/game/config/minigames.ts";
import { allCrops, type Crop, cropVariant } from "../functions/game/domain/crops.ts";
import { pixelate, type Rgba, zoomCrop } from "./crops.ts";
import { asStill } from "./webp.ts";

const CACHE_SECONDS = "31536000";   // the names are never reused, so browsers can keep the files for a year
const PARALLEL_UPLOADS = 8;
const ZOOM_QUALITY = 80;

function required(name: string): string {
  const value = Deno.env.get(name);
  if (!value) {
    console.error(`${name} is not set`);
    Deno.exit(2);
  }
  return value;
}

const folder = Deno.args[0];
if (!folder) {
  console.error("Usage: upload-card-images.ts <image-folder>");
  Deno.exit(2);
}

const storage = createClient(required("SUPABASE_URL"), required("SUPABASE_SERVICE_ROLE_KEY")).storage;
const sql = postgres(required("SUPABASE_DB_URL"), { prepare: false, max: 3, onnotice: () => {} });

async function upload(bucket: string, path: string, bytes: Uint8Array): Promise<void> {
  const { error } = await storage.from(bucket).upload(path, bytes, { contentType: "image/webp", cacheControl: CACHE_SECONDS });
  if (error) throw new Error(`${bucket}/${path}: ${error.message}`);
}

async function filesIn(bucket: string): Promise<Set<string>> {
  const names = new Set<string>();
  for (let offset = 0;; offset += 1000) {
    const { data, error } = await storage.from(bucket).list("", { limit: 1000, offset });
    if (error) throw new Error(`${bucket}: ${error.message}`);
    data.forEach((f) => names.add(f.name));
    if (data.length < 1000) return names;
  }
}

const toImageData = (img: Rgba) => new ImageData(img.data, img.width, img.height);

async function render(image: Rgba, crop: Crop): Promise<Uint8Array> {
  const bytes = crop.mode === "pixel"
    ? await encode(toImageData(pixelate(image, crop.cells)), { lossless: 1 })   // a few blocks: lossless keeps them exact
    : await encode(toImageData(zoomCrop(image, crop.fraction, crop.x, crop.y, ZOOM_CROP_PIXELS)), { quality: ZOOM_QUALITY });
  return new Uint8Array(bytes);
}

async function renderMissingCrops(cardId: string, bytes: Uint8Array): Promise<number> {
  const done = new Set((await sql<{ variant: string }[]>`select variant from card_crops where card_id = ${cardId}`).map((r) => r.variant));
  const todo = allCrops().filter((c) => !done.has(cropVariant(c)));
  if (!todo.length) return 0;

  const still = asStill(bytes);   // animated art: the crops come from its first frame
  const decoded = await decode(still.buffer.slice(still.byteOffset, still.byteOffset + still.byteLength) as ArrayBuffer);
  const image: Rgba = { width: decoded.width, height: decoded.height, data: decoded.data as Uint8ClampedArray<ArrayBuffer> };
  for (let i = 0; i < todo.length; i += PARALLEL_UPLOADS) {
    await Promise.all(todo.slice(i, i + PARALLEL_UPLOADS).map(async (crop) => {
      // the name is picked here (not by the database) so a row never points to a file that is not there yet
      const path = `${crypto.randomUUID()}.webp`;
      await upload(CARD_CROPS_BUCKET, path, await render(image, crop));
      await sql`insert into card_crops (card_id, variant, path) values (${cardId}, ${cropVariant(crop)}, ${path}) on conflict do nothing`;
    }));
  }
  return todo.length;
}

try {
  const cards = await sql<{ card_id: string; path: string }[]>`select card_id, path from card_images order by card_id`;
  const stored = await filesIn(CARD_IMAGES_BUCKET);
  const withoutArt: string[] = [];
  let images = 0, crops = 0;

  for (const { card_id: cardId, path } of cards) {
    const bytes = await Deno.readFile(`${folder}/${cardId}.webp`).catch(() => null);
    if (!bytes) {
      withoutArt.push(cardId);
      continue;
    }
    if (!stored.has(path)) {
      await upload(CARD_IMAGES_BUCKET, path, bytes);
      images++;
    }
    // After the upload, never before: the function hands out the URL of a card only once this is set
    await sql`update card_images set uploaded_at = coalesce(uploaded_at, now()) where card_id = ${cardId}`;
    const rendered = await renderMissingCrops(cardId, bytes);
    crops += rendered;
    console.log(`${cardId}: ${stored.has(path) ? "image already there" : "image uploaded"}, ${rendered} crops rendered`);
  }

  console.log(`Done: ${images} images uploaded, ${crops} crops rendered.`);
  if (withoutArt.length) {
    console.error(`No file in ${folder} for: ${withoutArt.join(", ")}`);
    Deno.exitCode = 1;
  }
} finally {
  await sql.end();
}
