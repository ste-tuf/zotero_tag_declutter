/**
 * Embedding worker: transformers.js + onnxruntime-web (WASM, one thread).
 *
 * Bundled separately (ESM) to content/scripts/embedder-worker.mjs and run as
 * a module ChromeWorker, so the model never blocks Zotero's UI.
 *
 * Local only: remote models are disabled, the onnxruntime CDN default is
 * replaced by the copy inside the plugin, and model files are read by the
 * plugin from the folder the user chose (sent here on request).
 */
import {
  env,
  pipeline,
  type FeatureExtractionPipeline,
} from "@huggingface/transformers";
import { VIRTUAL_MODEL_ROOT, type FromWorker, type ToWorker } from "./protocol";

/** The worker global (Gecko's typings describe a window, not a worker). */
declare const self: {
  postMessage(m: unknown, transfer?: ArrayBuffer[]): void;
  onmessage: ((ev: { data: ToWorker }) => void) | null;
};

const post = (m: FromWorker, transfer: ArrayBuffer[] = []) =>
  self.postMessage(m, transfer);

let extractor: FeatureExtractionPipeline | null = null;
let nextReq = 1;
const pendingFiles = new Map<
  number,
  { resolve: (b: ArrayBuffer) => void; reject: (e: Error) => void }
>();

function readModelFile(path: string): Promise<ArrayBuffer> {
  const reqId = nextReq++;
  return new Promise((resolve, reject) => {
    pendingFiles.set(reqId, { resolve, reject });
    post({ type: "readFile", reqId, path });
  });
}

/** transformers.js calls this for every file; only the model folder is served. */
async function localFetch(input: string | URL | Request): Promise<Response> {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (!url.startsWith(VIRTUAL_MODEL_ROOT)) {
    // Never go to the network.
    return new Response(null, { status: 404, statusText: `Blocked: ${url}` });
  }
  try {
    const buf = await readModelFile(url.slice(VIRTUAL_MODEL_ROOT.length));
    return new Response(buf, {
      status: 200,
      headers: { "content-length": String(buf.byteLength) },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

async function init(msg: Extract<ToWorker, { type: "init" }>) {
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = VIRTUAL_MODEL_ROOT;
  env.useFS = false;
  env.useFSCache = false;
  env.useBrowserCache = false;
  env.useCustomCache = false;
  env.useWasmCache = false;
  env.fetch = localFetch as typeof fetch;

  const wasm = env.backends.onnx.wasm;
  if (!wasm)
    throw new Error("onnxruntime WASM backend not available in this worker");
  // transformers.js sets wasmPaths to {mjs, wasm} on jsdelivr. Any `mjs` URL
  // or string prefix makes onnxruntime import() the WASM factory from there;
  // with only `wasm` set it uses the factory bundled in this script, and
  // with `wasmBinary` set it never fetches the .wasm either.
  const wasmURL = `${msg.ortBaseURL}ort-wasm-simd-threaded.wasm`;
  wasm.wasmPaths = { wasm: wasmURL };
  wasm.numThreads = 1; // threads need cross-origin isolation
  wasm.proxy = false;
  const res = await fetch(wasmURL);
  if (!res.ok)
    throw new Error(`Cannot read bundled onnxruntime WASM (${res.status})`);
  wasm.wasmBinary = await res.arrayBuffer();

  extractor = (await pipeline("feature-extraction", msg.modelName, {
    dtype: msg.dtype,
    device: "wasm",
    local_files_only: true,
  })) as FeatureExtractionPipeline;
  const probe = await extractor(["test"], { pooling: "mean", normalize: true });
  post({ type: "ready", dimension: probe.dims[probe.dims.length - 1] });
}

async function embed(msg: Extract<ToWorker, { type: "embed" }>) {
  if (!extractor) throw new Error("Model not loaded");
  const out = await extractor(msg.texts, { pooling: "mean", normalize: true });
  const dim = out.dims[out.dims.length - 1];
  const data = Float32Array.from(out.data as Float32Array);
  post({ type: "vectors", id: msg.id, dim, data }, [data.buffer]);
}

self.onmessage = (ev) => {
  const msg = ev.data;
  if (msg.type === "file") {
    const p = pendingFiles.get(msg.reqId);
    pendingFiles.delete(msg.reqId);
    if (!p) return;
    if (msg.ok) p.resolve(msg.buffer);
    else p.reject(new Error(msg.error));
    return;
  }
  const run = msg.type === "init" ? init(msg) : embed(msg);
  run.catch((e: unknown) =>
    post({
      type: "error",
      id: msg.type === "embed" ? msg.id : undefined,
      message:
        e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e),
    }),
  );
};
