// Builds the public website into dist/: minifies the JS and CSS, then obfuscates the JS, and versions their URLs in
// index.html with a hash of their content (a deploy can never leave a browser with an old script on a new backend).
//
// The sources are classic browser scripts, not ES modules: cards.js, app.js, games.js and social.js share their
// top-level names through the global scope, and some markup is generated with inline handlers
// (onclick="recycleCard(...)"). Those names must survive the build, so no bundler is used (Vite only bundles modules
// and would leave these scripts untouched).

import { createHash } from "node:crypto";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { gzipSync } from "node:zlib";
import { build, transform } from "esbuild";
import JavaScriptObfuscator from "javascript-obfuscator";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");

// Obfuscation is a deterrent, not a protection: every game rule is enforced server side. The options therefore favour
// a small, fast bundle over strength (no control-flow flattening or dead code, which cost CPU and bytes).
const OBFUSCATOR_OPTIONS = {
  target: "browser",
  // Must stay false: renaming top-level names breaks every cross-file reference (CARD_DATABASE, todayKey...).
  renameGlobals: false,
  identifierNamesGenerator: "mangled-shuffled",
  stringArray: true,
  stringArrayEncoding: ["base64"],
  stringArrayThreshold: 0.75,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  simplify: true,
  compact: true,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  transformObjectKeys: false,
  selfDefending: false,
  debugProtection: false,
  disableConsoleOutput: false,
  sourceMap: false,
};

const html = await readFile(join(root, "index.html"), "utf8");
const localRefs = pattern => [...html.matchAll(pattern)].map(match => match[1]).filter(ref => !/^(https?:)?\/\//.test(ref));
const scripts = localRefs(/<script[^>]*\ssrc="([^"?]+)/g);
const styles = localRefs(/<link[^>]*\shref="([^"?]+\.css)/g);
if (!scripts.length || !styles.length) throw new Error("index.html: no local script or stylesheet found, did its markup change?");

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await cp(join(root, "assets"), join(dist, "assets"), { recursive: true });

// A WebP encoder for the browsers whose canvas cannot make WebP (Safari), used by admin.js for the art of the cards. Bundled
// here, from the version pinned in pnpm-lock.yaml, and served from our own origin: a library fetched from a CDN would run with
// the admin's session. The codec looks for its .wasm files next to itself, so they are copied beside the bundle.
const jsquash = join(root, "node_modules", "@jsquash", "webp");
await build({ entryPoints: [join(jsquash, "encode.js")], bundle: true, format: "esm", minify: true, outfile: join(dist, "vendor", "webp-encode.js") });
for (const wasm of ["webp_enc.wasm", "webp_enc_simd.wasm"]) await cp(join(jsquash, "codec", "enc", wasm), join(dist, "vendor", wasm));

const kB = bytes => `${(bytes / 1000).toFixed(1)} kB`;
const versions = new Map();   // built file -> hash of its content
async function emit(file, source, built) {
  const target = join(dist, file);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, built);
  versions.set(file, createHash("sha256").update(built).digest("hex").slice(0, 10));
  const size = Buffer.byteLength(built);
  console.log(`${file.padEnd(12)} ${kB(Buffer.byteLength(source)).padStart(9)} -> ${kB(size).padStart(9)}  (gzip ${kB(gzipSync(built).length)})`);
}

for (const [index, file] of scripts.entries()) {
  const source = await readFile(join(root, file), "utf8");
  const { code: minified } = await transform(source, { loader: "js", minify: true });
  const obfuscated = JavaScriptObfuscator.obfuscate(minified, {
    ...OBFUSCATOR_OPTIONS,
    // All scripts share one global scope: distinct prefixes keep each file's generated helpers from colliding.
    identifiersPrefix: `s${index}`,
    // Fixed seed so that an unchanged source gives a byte-identical file, which keeps builds comparable.
    seed: 1000 + index,
  }).getObfuscatedCode();
  new Script(obfuscated, { filename: file }); // throws, and fails the deploy, if the output does not parse
  await emit(file, source, obfuscated);
}

for (const file of styles) {
  const source = await readFile(join(root, file), "utf8");
  const { code } = await transform(source, { loader: "css", minify: true });
  await emit(file, source, code);
}

// The hash replaces whatever "?v=" index.html carries, which therefore never needs a manual bump
const versioned = html.replace(/((?:src|href)=")([^"?]+)(?:\?[^"]*)?"/g, (match, attribute, file) =>
  versions.has(file) ? `${attribute}${file}?v=${versions.get(file)}"` : match);
for (const [file, hash] of versions) {
  if (!versioned.includes(`"${file}?v=${hash}"`)) throw new Error(`index.html: could not version ${file}`);
}
await writeFile(join(dist, "index.html"), versioned);
console.log(`index.html   versioned ${[...versions].map(([file, hash]) => `${file}?v=${hash}`).join(" ")}`);
