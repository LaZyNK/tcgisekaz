import { assert, assertEquals, assertThrows } from "@std/assert";
import { decode, encode } from "@jsquash/webp";
import { asStill } from "./webp.ts";

const text = (s: string) => new TextEncoder().encode(s);
const le = (value: number, bytes: number) => Array.from({ length: bytes }, (_, i) => (value >> (8 * i)) & 255);

function chunk(type: string, payload: number[] | Uint8Array): Uint8Array {
  const body = Uint8Array.from(payload);
  const out = new Uint8Array(8 + body.length + (body.length & 1));
  out.set(text(type), 0);
  out.set(le(body.length, 4), 4);
  out.set(body, 8);
  return out;
}
const concat = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const riff = (...parts: Uint8Array[]) => {
  const body = concat(text("WEBP"), ...parts);
  return concat(text("RIFF"), Uint8Array.from(le(body.length, 4)), body);
};

/** A lossless still of `size` × `size` pixels, all of the same grey. */
async function still(size: number, grey: number): Promise<Uint8Array> {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) data.set([grey, grey, grey, 255], i * 4);
  return new Uint8Array(await encode(new ImageData(data, size, size), { lossless: 1 }));
}

/** What the picture data of a still WebP is made of (its VP8L / VP8 chunk), wrapped into an animation frame. */
function frameOf(stillWebp: Uint8Array, size: number, offset = 0): Uint8Array {
  const picture = stillWebp.subarray(12);   // simple still files hold nothing but the picture chunk
  return chunk("ANMF", [...le(offset / 2, 3), ...le(0, 3), ...le(size - 1, 3), ...le(size - 1, 3), ...le(100, 3), 0, ...picture]);
}
const animation = (size: number, ...frames: Uint8Array[]) =>
  riff(chunk("VP8X", [0x12, 0, 0, 0, ...le(size - 1, 3), ...le(size - 1, 3)]), chunk("ANIM", [0, 0, 0, 0, 0, 0]), ...frames);

const greyOf = async (webp: Uint8Array) => (await decode(webp.buffer.slice(webp.byteOffset, webp.byteOffset + webp.byteLength) as ArrayBuffer)).data[0];

Deno.test("asStill: a still image is returned untouched", async () => {
  const dark = await still(8, 40);
  assertEquals(asStill(dark), dark);
});

Deno.test("asStill: an animation gives its first frame, as an image the decoder reads", async () => {
  const first = await still(8, 40), second = await still(8, 200);
  const frame = asStill(animation(8, frameOf(first, 8), frameOf(second, 8)));
  const decoded = await decode(frame.buffer.slice(frame.byteOffset, frame.byteOffset + frame.byteLength) as ArrayBuffer);
  assertEquals([decoded.width, decoded.height], [8, 8]);
  assertEquals(await greyOf(frame), 40);
  assert(await greyOf(asStill(animation(8, frameOf(second, 8), frameOf(first, 8)))) === 200);
});

Deno.test("asStill: refuses an animation whose first frame covers only part of the picture", async () => {
  const small = await still(4, 40);
  assertThrows(() => asStill(animation(8, frameOf(small, 4, 2))), Error, "does not cover");
});
