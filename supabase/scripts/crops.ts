/** Raw 8-bit RGBA picture, row by row. */
export interface Rgba {
  width: number;
  height: number;
  data: Uint8ClampedArray<ArrayBuffer>;
}

/** Pixel mode: the image averaged down to `cells` × `cells` colour blocks (the browser enlarges it without smoothing). */
export function pixelate(src: Rgba, cells: number): Rgba {
  const data = new Uint8ClampedArray(cells * cells * 4);
  for (let cy = 0; cy < cells; cy++) {
    const y0 = Math.floor(cy * src.height / cells);
    const y1 = Math.max(y0 + 1, Math.floor((cy + 1) * src.height / cells));
    for (let cx = 0; cx < cells; cx++) {
      const x0 = Math.floor(cx * src.width / cells);
      const x1 = Math.max(x0 + 1, Math.floor((cx + 1) * src.width / cells));
      const sum = [0, 0, 0, 0];
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          for (let c = 0; c < 4; c++) sum[c] += src.data[(y * src.width + x) * 4 + c];
        }
      }
      const count = (y1 - y0) * (x1 - x0);
      for (let c = 0; c < 4; c++) data[(cy * cells + cx) * 4 + c] = Math.round(sum[c] / count);
    }
  }
  return { width: cells, height: cells, data };
}

/**
 * Zoom mode: a square window as wide as `fraction` of the image, enlarged to `size` × `size`.
 * `x` and `y` (0 to 1) place the window in the room it has to move: 0 is the top / left edge, 1 the bottom / right one.
 */
export function zoomCrop(src: Rgba, fraction: number, x: number, y: number, size: number): Rgba {
  const side = fraction * Math.min(src.width, src.height);
  const left = x * (src.width - side);
  const top = y * (src.height - side);
  const data = new Uint8ClampedArray(size * size * 4);
  for (let oy = 0; oy < size; oy++) {
    const sy = Math.min(src.height - 1, Math.max(0, top + (oy + 0.5) * side / size - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(src.height - 1, y0 + 1), fy = sy - y0;
    for (let ox = 0; ox < size; ox++) {
      const sx = Math.min(src.width - 1, Math.max(0, left + (ox + 0.5) * side / size - 0.5));
      const x0 = Math.floor(sx), x1 = Math.min(src.width - 1, x0 + 1), fx = sx - x0;
      for (let c = 0; c < 4; c++) {
        const at = (px: number, py: number) => src.data[(py * src.width + px) * 4 + c];
        const upper = at(x0, y0) * (1 - fx) + at(x1, y0) * fx;
        const lower = at(x0, y1) * (1 - fx) + at(x1, y1) * fx;
        data[(oy * size + ox) * 4 + c] = Math.round(upper * (1 - fy) + lower * fy);
      }
    }
  }
  return { width: size, height: size, data };
}
