// Copy the onnxruntime-web WASM binary into the add-on, so the embedding
// worker never fetches it from a CDN. The file is git-ignored (14 MB).
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const wasm = require.resolve("onnxruntime-web/ort-wasm-simd-threaded.wasm");
const out = "addon/content/ort";
mkdirSync(out, { recursive: true });
copyFileSync(wasm, join(out, "ort-wasm-simd-threaded.wasm"));
console.log(`copied onnxruntime WASM to ${out}/`);
