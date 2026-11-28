// The WebP decoder only reads still images, but some cards have animated art: their crops use the first frame.

const FRAME_HEADER_BYTES = 16;   // x, y, width, height, duration (3 bytes each) and flags (1 byte)
const VP8X_ANIMATION_FLAG = 0x02;
const VP8X_ALPHA_FLAG = 0x10;

const fourcc = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));
const u24 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8) | (b[at + 2] << 16);
const u32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at, true);

interface Chunk {
  type: string;
  payload: Uint8Array;
}

/** The chunks of a RIFF container (a WebP file, or the frame data inside an animation frame). */
function chunksOf(bytes: Uint8Array, from: number): Chunk[] {
  const chunks: Chunk[] = [];
  for (let at = from; at + 8 <= bytes.length;) {
    const size = u32(bytes, at + 4);
    chunks.push({ type: fourcc(bytes, at), payload: bytes.subarray(at + 8, at + 8 + size) });
    at += 8 + size + (size & 1);   // chunks are padded to an even length
  }
  return chunks;
}

function chunk(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length + (payload.length & 1));
  out.set(new TextEncoder().encode(type), 0);
  new DataView(out.buffer).setUint32(4, payload.length, true);
  out.set(payload, 8);
  return out;
}

const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

/** The file itself when it is a still image, otherwise its first frame as a still WebP. */
export function asStill(webp: Uint8Array): Uint8Array {
  const chunks = chunksOf(webp, 12);
  const header = chunks.find((c) => c.type === "VP8X");
  if (!header || !(header.payload[0] & VP8X_ANIMATION_FLAG)) return webp;

  const canvasWidth = u24(header.payload, 4) + 1, canvasHeight = u24(header.payload, 7) + 1;
  const first = chunks.find((c) => c.type === "ANMF");
  if (!first) throw new Error("animated WebP without a frame");
  const frame = first.payload;
  const covers = u24(frame, 0) === 0 && u24(frame, 3) === 0 && u24(frame, 6) + 1 === canvasWidth && u24(frame, 9) + 1 === canvasHeight;
  if (!covers) throw new Error("the first frame of this animated WebP does not cover the whole picture");

  const data = frame.subarray(FRAME_HEADER_BYTES);
  const hasAlpha = chunksOf(data, 0).some((c) => c.type === "ALPH" || c.type === "VP8L");
  const vp8x = new Uint8Array(10);
  vp8x[0] = hasAlpha ? VP8X_ALPHA_FLAG : 0;
  vp8x.set([(canvasWidth - 1) & 255, ((canvasWidth - 1) >> 8) & 255, ((canvasWidth - 1) >> 16) & 255], 4);
  vp8x.set([(canvasHeight - 1) & 255, ((canvasHeight - 1) >> 8) & 255, ((canvasHeight - 1) >> 16) & 255], 7);

  const body = concat([new TextEncoder().encode("WEBP"), chunk("VP8X", vp8x), data]);
  const riff = new Uint8Array(8);
  riff.set(new TextEncoder().encode("RIFF"), 0);
  new DataView(riff.buffer).setUint32(4, body.length, true);
  return concat([riff, body]);
}
