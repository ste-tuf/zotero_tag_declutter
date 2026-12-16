# Embeddings run in a module worker with onnxruntime bundled in the plugin

transformers.js runs in its own module `ChromeWorker` (`content/scripts/embedder-worker.mjs`, a separate esbuild bundle), not in the plugin's main script. The plugin reads the model files from the user's folder with `IOUtils` and hands them to the worker through a custom `env.fetch`. onnxruntime-web's WASM binary ships inside the XPI. The worker sets `wasmPaths` to `{ wasm }` only, and sets `wasmBinary` too. The default transformers.js `wasmPaths` (jsdelivr, with an `mjs` URL) would make onnxruntime `import()` its factory from the CDN. With `{ wasm }` only, it uses the factory bundled in the script (`onnxruntime-web/wasm` bundle, aliased at build).

## Why

- The plugin's main script is a `loadSubScript` sandbox, where dynamic `import()` is unreliable. A module worker can host ESM.
- Embedding ~10k tags must not freeze Zotero's window.
- Local only (ADR 0001): remote models are off, and any URL outside the virtual model folder gets a 404 from the worker's `fetch`.

## Consequences

- The XPI grows by ~15 MB (WASM 14 MB + worker 1.2 MB). The model itself is not bundled.
- Single-threaded WASM: threads would need cross-origin isolation.
- Comparing every pair of 10k vectors is O(n²). Above 2,000 tags, 128-bit random-hyperplane signatures filter the pairs before the exact cosine: about 4× faster on a Library-sized test (30 s → 7 s), with under 0.5% of pairs missed right at the threshold.
- Unverified until run in Zotero 10: that module `ChromeWorker`s are allowed there. If not, `tools/embed_server.py` on localhost is the fallback.
