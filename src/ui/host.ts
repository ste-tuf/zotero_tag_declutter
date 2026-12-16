/**
 * What the window needs from where it runs. In Zotero, `zotero/openWindow.ts`
 * fills it from `addon.api`; the browser preview and the tests fill it from
 * `MemoryLibrary`.
 */
import type { EmbeddingConfig } from "../backend/zotero/createBackend";
import type { EmbeddingStatus, TagDeclutterService } from "../backend/service";
import type { TableOptions, TableView } from "./dom/table";

export interface EmbeddingHost {
  getConfig(): EmbeddingConfig;
  configure(patch: Partial<EmbeddingConfig>): Promise<EmbeddingStatus>;
  checkModelDir(
    dir: string,
    dtype: EmbeddingConfig["dtype"],
  ): Promise<{ ok: boolean; missing: string[] }>;
}

export interface Host {
  service: TagDeclutterService;
  /** For the bottom bar: "Personal library". */
  libraryName: string;
  /** Set when data.json was unreadable at startup (defaults loaded). */
  startupError?: string | null;
  embedding?: EmbeddingHost;
  /** Save text to a file the user picks. False if cancelled. */
  saveText?(suggestedName: string, text: string): Promise<boolean>;
  /** Read a text file the user picks. Null if cancelled. */
  openText?(): Promise<string | null>;
  /** Pick a folder (the embedding model). */
  pickFolder?(): Promise<string | null>;
  /** Open a web page in the system browser (not in the plugin window). */
  openURL?(url: string): void;
  /** Put text on the clipboard. */
  copyText?(text: string): void;
  /** Show an item in Zotero's main window. */
  showItem?(itemID: number): void;
  /** Zotero's virtualized-table when available; otherwise SimpleTable. */
  createTable?(opts: TableOptions): TableView | null;
}
