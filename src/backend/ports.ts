import type { TagAssignment, ZoteroTagType } from "./model/types";

/**
 * What the backend needs from Zotero. The real adapter
 * (`zotero/zoteroLibrary.ts`) uses only Zotero's JavaScript API for writes,
 * so every change syncs normally (ADR 0001). Tests use `MemoryLibrary`.
 */
export interface LibraryPort {
  /** Every tag on every item of the Library, trash included (flagged). */
  readAssignments(tagNames?: string[]): Promise<TagAssignment[]>;
  /** All tag names known to the Library, even with no items. */
  readTagNames(): Promise<string[]>;

  /** Rename everywhere; if `newName` exists, Zotero merges the two. */
  renameTag(oldName: string, newName: string): Promise<void>;
  /** Remove tags from every item. */
  deleteTags(names: string[]): Promise<void>;
  /** Low-level item edits, used by Undo. */
  applyItemTagChanges(changes: ItemTagChange[]): Promise<void>;

  /** For "Project linked to a collection". */
  listCollections(): Promise<CollectionInfo[]>;
  /** Item IDs in a collection (optionally with sub-collections). */
  collectionItemIDs(
    collectionKey: string,
    recursive: boolean,
  ): Promise<number[]>;
  /** Titles etc. for showing which items carry a tag. */
  describeItems(itemIDs: number[]): Promise<ItemSummary[]>;
}

export interface ItemTagChange {
  itemID: number;
  itemKey: string;
  add: { tag: string; type: ZoteroTagType }[];
  remove: string[];
}

export interface CollectionInfo {
  key: string;
  name: string;
  parentKey: string | null;
}

export interface ItemSummary {
  itemID: number;
  itemKey: string;
  title: string;
  creators: string;
  year: string;
  itemType: string;
}

/** Text files in the plugin's folder of the Zotero data directory. */
export interface StoragePort {
  readText(name: string): Promise<string | null>;
  writeText(name: string, text: string): Promise<void>;
  readBytes(name: string): Promise<Uint8Array | null>;
  writeBytes(name: string, bytes: Uint8Array): Promise<void>;
  /** Human-readable location, for the UI. */
  describe(): string;
}

/** Turns tag text into unit-length vectors. */
export interface Embedder {
  readonly modelId: string;
  embed(
    texts: string[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<Float32Array[]>;
  dispose(): Promise<void>;
}
