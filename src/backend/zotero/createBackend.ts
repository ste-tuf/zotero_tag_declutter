import { config } from "../../../package.json";
import { getPref, setPref } from "../../utils/prefs";
import type { EmbeddingStatus } from "../service";
import { TagDeclutterService } from "../service";
import {
  checkModelDir,
  LocalHttpEmbedder,
  TransformersEmbedder,
} from "./embedders";
import { watchLibrary } from "./notifier";
import { ZoteroLibrary } from "./zoteroLibrary";
import { ZoteroStorage } from "./zoteroStorage";

export type EmbeddingBackend = "none" | "transformers" | "http";

export interface EmbeddingConfig {
  backend: EmbeddingBackend;
  /** transformers: folder downloaded once by the user. */
  modelDir: string;
  /** Cache key for vectors; the model's name. */
  modelId: string;
  dtype: "q8" | "fp32" | "fp16";
  /** http: base URL of tools/embed_server.py. */
  serverURL: string;
}

export function readEmbeddingConfig(): EmbeddingConfig {
  return {
    backend: (getPref("embedding.backend") as EmbeddingBackend) || "none",
    modelDir: getPref("embedding.modelDir") || "",
    modelId:
      getPref("embedding.modelId") || "paraphrase-multilingual-MiniLM-L12-v2",
    dtype: (getPref("embedding.dtype") as EmbeddingConfig["dtype"]) || "q8",
    serverURL: getPref("embedding.serverURL") || "http://127.0.0.1:8765",
  };
}

function writeEmbeddingConfig(c: EmbeddingConfig) {
  setPref("embedding.backend", c.backend);
  setPref("embedding.modelDir", c.modelDir);
  setPref("embedding.modelId", c.modelId);
  setPref("embedding.dtype", c.dtype);
  setPref("embedding.serverURL", c.serverURL);
}

/**
 * Everything the UI needs, created once at startup and exposed as
 * `addon.api` (and `Zotero.TagDeclutter.api` for the Run JavaScript console).
 */
export class Backend {
  readonly service: TagDeclutterService;
  readonly library: ZoteroLibrary;
  readonly storage: ZoteroStorage;
  private unwatch: (() => void) | null = null;
  private initError: Error | null = null;

  constructor() {
    this.library = new ZoteroLibrary();
    this.storage = new ZoteroStorage();
    this.service = new TagDeclutterService(this.library, this.storage);
  }

  /** Load data and the Library; never throws (see `startupError`). */
  async start(): Promise<void> {
    try {
      await this.service.init();
    } catch (e) {
      // data.json unreadable: defaults loaded and the bad file kept aside
      this.initError = e as Error;
      Zotero.logError(e as Error);
      if (!this.service.isLoaded)
        await this.service.refresh().catch((err) => Zotero.logError(err));
    }
    this.unwatch = watchLibrary(() => {
      this.service.refresh().catch((e) => Zotero.logError(e));
    });
    // the model loads lazily on first use; this only wires it
    await this.applyEmbeddingConfig(readEmbeddingConfig()).catch((e) =>
      Zotero.logError(e),
    );
  }

  get startupError(): string | null {
    return this.initError?.message ?? null;
  }

  getEmbeddingConfig(): EmbeddingConfig {
    return readEmbeddingConfig();
  }

  /** Save the config and switch embedder. Does not load the model: call `service.testEmbedder()`. */
  async configureEmbedding(
    patch: Partial<EmbeddingConfig>,
  ): Promise<EmbeddingStatus> {
    const next = { ...readEmbeddingConfig(), ...patch };
    if (next.backend === "transformers") {
      const check = await checkModelDir(next.modelDir, next.dtype);
      if (!check.ok)
        throw new Error(`Model folder is missing: ${check.missing.join(", ")}`);
    }
    await this.applyEmbeddingConfig(next);
    writeEmbeddingConfig(next);
    return this.service.getEmbeddingStatus();
  }

  /** Check a model folder without saving anything. */
  checkModelDir(dir: string, dtype: EmbeddingConfig["dtype"] = "q8") {
    return checkModelDir(dir, dtype);
  }

  private async applyEmbeddingConfig(c: EmbeddingConfig) {
    if (c.backend === "transformers" && c.modelDir) {
      await this.service.setEmbedder(
        new TransformersEmbedder({
          modelDir: c.modelDir,
          modelId: `${c.modelId}-${c.dtype}`,
          dtype: c.dtype,
          workerURL: `chrome://${config.addonRef}/content/scripts/embedder-worker.mjs`,
          ortBaseURL: `chrome://${config.addonRef}/content/ort/`,
        }),
      );
    } else if (c.backend === "http") {
      await this.service.setEmbedder(
        new LocalHttpEmbedder(c.serverURL, `${c.modelId}-http`),
      );
    } else {
      await this.service.setEmbedder(null);
    }
  }

  async dispose(): Promise<void> {
    this.unwatch?.();
    this.unwatch = null;
    await this.service.setEmbedder(null).catch(() => undefined);
  }
}
