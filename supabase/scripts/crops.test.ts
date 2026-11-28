import { assertEquals } from "@std/assert";
import { pixelate, type Rgba, zoomCrop } from "./crops.ts";

/** A grey picture whose brightness is `shade(x, y)`. */
function picture(width: number, height: number, shade: (x: number, y: number) => number): Rgba {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set([shade(x, y), shade(x, y), shade(x, y), 255], (y * width + x) * 4);
  }
  return { width, height, data };
}
const shades = (img: Rgba) => Array.from({ length: img.width * img.height }, (_, i) => img.data[i * 4]);

Deno.test("pixelate: each cell is the mean of the part of the image it covers", () => {
  // the top-left quadrant is a 0 / 100 checkerboard, which must average out to 50
  const image = picture(8, 8, (x, y) => (x < 4 ? (y < 4 ? ((x + y) % 2 ? 0 : 100) : 200) : (y < 4 ? 100 : 40)));
  const small = pixelate(image, 2);
  assertEquals([small.width, small.height], [2, 2]);
  assertEquals(shades(small), [50, 100, 200, 40]);
  assertEquals(Array.from(small.data.filter((_, i) => i % 4 === 3)), [255, 255, 255, 255]);
});

Deno.test("pixelate: a source thinner than the cells feeds every cell, a source as large keeps its pixels", () => {
  assertEquals(shades(pixelate(picture(4, 1, (x) => x * 10), 2)), [5, 25, 5, 25]);
  assertEquals(shades(pixelate(picture(3, 3, (x, y) => x + y * 3), 3)), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
});

Deno.test("zoomCrop: x and y put the window on the edges of the image", () => {
  const image = picture(100, 100, (x, y) => (x < 50 ? (y < 50 ? 10 : 90) : (y < 50 ? 50 : 250)));
  /** The single shade of a crop that lies inside one quadrant (null when it is not flat). */
  const flatShade = (x: number, y: number) => {
    const [first, ...rest] = shades(zoomCrop(image, 0.2, x, y, 4));
    return rest.every((v) => v === first) ? first : null;
  };
  assertEquals([flatShade(0, 0), flatShade(1, 0), flatShade(0, 1), flatShade(1, 1)], [10, 50, 90, 250]);
});

Deno.test("zoomCrop: the whole image enlarged keeps its layout, a smaller window is smoothed, not blocky", () => {
  const whole = zoomCrop(picture(4, 4, (x) => x * 80), 1, 0, 0, 4);
  assertEquals([whole.width, whole.height], [4, 4]);
  assertEquals(shades(whole).slice(0, 4), [0, 80, 160, 240]);

  const ramp = zoomCrop(picture(100, 100, (x) => x * 2), 0.1, 0.5, 0.5, 16);
  const row = shades(ramp).slice(0, 16);
  assertEquals(row.every((v, i) => i === 0 || v >= row[i - 1]) && new Set(row).size > 8, true);
});
