import type { FromWorker, ToWorker } from "../../embedding/protocol";
import type { Embedder } from "../ports";

export interface TransformersEmbedderOptions {
  /** Folder with config.json, tokenizer.json, tokenizer_config.json, onnx/<model>.onnx */
  modelDir: string;
  /** Cache key; use the model's name. */
  modelId: string;
  dtype?: "q8" | "fp32" | "fp16";
  /** chrome:// URL of the worker script. */
  workerURL: string;
  /** chrome:// URL prefix of the bundled onnxruntime files, ending in `/`. */
  ortBaseURL: string;
  /** Model load timeout. Default 3 min. */
  timeoutMs?: number;
}

/**
 * transformers.js running in a module ChromeWorker. The worker asks for
 * model files by relative path; only files inside `modelDir` are served.
 */
export class TransformersEmbedder implements Embedder {
  readonly modelId: string;
  dimension = 0;
  private worker: Worker | null = null;
  private ready: Promise<void> | null = null;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (v: Float32Array[]) => void; reject: (e: Error) => void }
  >();

  constructor(private opts: TransformersEmbedderOptions) {
    this.modelId = opts.modelId;
  }

  private createWorker(): Worker {
    const g = globalThis as unknown as { ChromeWorker?: typeof Worker };
    const Ctor =
      g.ChromeWorker ??
      (Zotero.getMainWindow() as unknown as { ChromeWorker: typeof Worker })
        .ChromeWorker;
    return new Ctor(this.opts.workerURL, {
      type: "module",
      name: "tag-declutter-embedder",
    });
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = this.createWorker();
      } catch (e) {
        reject(
          new Error(
            `Cannot start the embedding worker: ${(e as Error).message}`,
          ),
        );
        return;
      }
      this.worker = worker;
      const timer = setTimeout(
        () => reject(new Error("Loading the model timed out")),
        this.opts.timeoutMs ?? 180_000,
      );
      worker.onerror = (event: Event) => {
        const ev = event as ErrorEvent;
        clearTimeout(timer);
        const err = new Error(
          `Embedding worker failed: ${ev.message || "unknown error"} (${ev.filename}:${ev.lineno})`,
        );
        reject(err);
        this.failAll(err);
      };
      worker.onmessage = (event: Event) => {
        const m = (event as MessageEvent).data as FromWorker;
        switch (m.type) {
          case "readFile":
            void this.serveFile(m.reqId, m.path);
            break;
          case "ready":
            clearTimeout(timer);
            this.dimension = m.dimension;
            resolve();
            break;
          case "vectors": {
            const p = this.pending.get(m.id);
            this.pending.delete(m.id);
            const out: Float32Array[] = [];
            for (let i = 0; i < m.data.length; i += m.dim)
              out.push(m.data.slice(i, i + m.dim));
            p?.resolve(out);
            break;
          }
          case "error":
            if (m.id === undefined) {
              clearTimeout(timer);
              reject(new Error(m.message));
            } else {
              const p = this.pending.get(m.id);
              this.pending.delete(m.id);
              p?.reject(new Error(m.message));
            }
            break;
        }
      };
      this.send({
        type: "init",
        modelName: "model",
        dtype: this.opts.dtype ?? "q8",
        ortBaseURL: this.opts.ortBaseURL,
      });
    });
    // a failed start can be retried
    this.ready.catch(() => {
      this.worker?.terminate();
      this.worker = null;
      this.ready = null;
    });
    return this.ready;
  }

  private send(m: ToWorker, transfer: ArrayBuffer[] = []) {
    this.worker!.postMessage(m, transfer);
  }

  private failAll(err: Error) {
    for (const p of this.pending.values()) p.reject(err);
    this.pending.clear();
  }

  /** Serve `<modelDir>/<rel>`; the worker sees the folder as "model/". */
  private async serveFile(reqId: number, rel: string) {
    try {
      const inside = rel.startsWith("model/")
        ? rel.slice("model/".length)
        : rel;
      const parts = inside.split("/").filter(Boolean);
      if (parts.some((p) => p === ".." || p === "."))
        throw new Error("path outside the model folder");
      const path = PathUtils.join(this.opts.modelDir, ...parts);
      if (!(await IOUtils.exists(path))) throw new Error("not found");
      const bytes = await IOUtils.read(path);
      const buffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ) as ArrayBuffer;
      this.send({ type: "file", reqId, ok: true, buffer }, [buffer]);
    } catch (e) {
      this.send({
        type: "file",
        reqId,
        ok: false,
        error: (e as Error).message,
      });
    }
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (!texts.length) return [];
    await this.start();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ type: "embed", id, texts });
    });
  }

  async dispose(): Promise<void> {
    this.failAll(new Error("Embedder closed"));
    this.worker?.terminate();
    this.worker = null;
    this.ready = null;
  }
}

/** Check the folder looks like a transformers.js model before starting the worker. */
export async function checkModelDir(
  modelDir: string,
  dtype: "q8" | "fp32" | "fp16" = "q8",
): Promise<{ ok: boolean; missing: string[] }> {
  const onnx =
    dtype === "q8"
      ? "model_quantized.onnx"
      : dtype === "fp16"
        ? "model_fp16.onnx"
        : "model.onnx";
  const required = [
    "config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    `onnx/${onnx}`,
  ];
  const missing: string[] = [];
  for (const rel of required) {
    if (!(await IOUtils.exists(PathUtils.join(modelDir, ...rel.split("/")))))
      missing.push(rel);
  }
  return { ok: missing.length === 0, missing };
}

/**
 * Fallback from ADR 0001: a model server on this computer
 * (tools/embed_server.py). Only localhost addresses are accepted.
 */
export class LocalHttpEmbedder implements Embedder {
  constructor(
    private baseURL: string,
    readonly modelId: string,
  ) {
    const u = new URL(baseURL);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) {
      throw new Error("The model server must run on this computer (localhost)");
    }
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (!texts.length) return [];
    const xhr = await Zotero.HTTP.request(
      "POST",
      `${this.baseURL.replace(/\/$/, "")}/embed`,
      {
        body: JSON.stringify({ texts }),
        headers: { "Content-Type": "application/json" },
        responseType: "json",
        timeout: 120_000,
      },
    );
    const res = xhr.response as { vectors: number[][] };
    return res.vectors.map((v) => {
      const f = Float32Array.from(v);
      const n = Math.hypot(...f) || 1;
      return f.map((x) => x / n);
    });
  }

  async dispose(): Promise<void> {}
}
