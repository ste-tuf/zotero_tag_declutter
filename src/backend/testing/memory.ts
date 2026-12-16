import type { TagAssignment, ZoteroTagType } from "../model/types";
import type {
  CollectionInfo,
  Embedder,
  ItemSummary,
  ItemTagChange,
  LibraryPort,
  StoragePort,
} from "../ports";

interface MemItem {
  id: number;
  key: string;
  title: string;
  inTrash: boolean;
  tags: Map<string, ZoteroTagType>;
  collections: string[];
}

/**
 * A Library in memory that behaves like Zotero for tags: rename onto an
 * existing name merges, delete removes from every item. For unit tests and
 * for building the UI without Zotero.
 */
export class MemoryLibrary implements LibraryPort {
  items = new Map<number, MemItem>();
  collections: CollectionInfo[] = [];
  /** Names Zotero still knows without items (purged on delete). */
  orphanTags = new Set<string>();
  /** Set to make the n-th rename throw, to test partial failures. */
  failOnRenameCall: number | null = null;
  private renameCalls = 0;

  addItem(
    id: number,
    tags: (string | [string, ZoteroTagType])[],
    opts: { title?: string; inTrash?: boolean; collections?: string[] } = {},
  ): this {
    this.items.set(id, {
      id,
      key: `K${String(id).padStart(7, "0")}`,
      title: opts.title ?? `Item ${id}`,
      inTrash: opts.inTrash ?? false,
      tags: new Map(tags.map((t) => (typeof t === "string" ? [t, 0] : t))),
      collections: opts.collections ?? [],
    });
    return this;
  }

  async readAssignments(tagNames?: string[]): Promise<TagAssignment[]> {
    const filter = tagNames ? new Set(tagNames) : null;
    const out: TagAssignment[] = [];
    for (const it of this.items.values()) {
      for (const [tag, type] of it.tags) {
        if (filter && !filter.has(tag)) continue;
        out.push({
          itemID: it.id,
          itemKey: it.key,
          tag,
          type,
          inTrash: it.inTrash,
        });
      }
    }
    return out;
  }

  async readTagNames(): Promise<string[]> {
    const s = new Set(this.orphanTags);
    for (const it of this.items.values())
      for (const t of it.tags.keys()) s.add(t);
    return [...s];
  }

  async renameTag(oldName: string, newName: string): Promise<void> {
    this.renameCalls++;
    if (this.failOnRenameCall === this.renameCalls)
      throw new Error("simulated failure");
    for (const it of this.items.values()) {
      const type = it.tags.get(oldName);
      if (type === undefined) continue;
      it.tags.delete(oldName);
      if (!it.tags.has(newName)) it.tags.set(newName, type);
    }
    this.orphanTags.delete(oldName);
  }

  async deleteTags(names: string[]): Promise<void> {
    for (const it of this.items.values())
      names.forEach((n) => it.tags.delete(n));
    names.forEach((n) => this.orphanTags.delete(n));
  }

  async applyItemTagChanges(changes: ItemTagChange[]): Promise<void> {
    for (const c of changes) {
      const it = this.items.get(c.itemID);
      if (!it) continue;
      c.remove.forEach((t) => it.tags.delete(t));
      c.add.forEach((a) => it.tags.set(a.tag, a.type));
    }
  }

  async listCollections(): Promise<CollectionInfo[]> {
    return this.collections;
  }

  async collectionItemIDs(
    collectionKey: string,
    recursive: boolean,
  ): Promise<number[]> {
    const keys = new Set([collectionKey]);
    if (recursive) {
      let grew = true;
      while (grew) {
        grew = false;
        for (const c of this.collections) {
          if (c.parentKey && keys.has(c.parentKey) && !keys.has(c.key)) {
            keys.add(c.key);
            grew = true;
          }
        }
      }
    }
    return [...this.items.values()]
      .filter((it) => !it.inTrash && it.collections.some((k) => keys.has(k)))
      .map((it) => it.id);
  }

  async describeItems(itemIDs: number[]): Promise<ItemSummary[]> {
    return itemIDs
      .map((id) => this.items.get(id))
      .filter((it): it is MemItem => !!it)
      .map((it) => ({
        itemID: it.id,
        itemKey: it.key,
        title: it.title,
        creators: "",
        year: "",
        itemType: "journalArticle",
      }));
  }

  /** Tag -> sorted item ids, for assertions. */
  tagMap(): Record<string, number[]> {
    const out: Record<string, number[]> = {};
    for (const it of this.items.values())
      for (const t of it.tags.keys()) (out[t] ??= []).push(it.id);
    for (const k of Object.keys(out)) out[k].sort((a, b) => a - b);
    return out;
  }
}

export class MemoryStorage implements StoragePort {
  files = new Map<string, string | Uint8Array>();
  async readText(name: string) {
    const v = this.files.get(name);
    return typeof v === "string" ? v : null;
  }
  async writeText(name: string, text: string) {
    this.files.set(name, text);
  }
  async readBytes(name: string) {
    const v = this.files.get(name);
    return v instanceof Uint8Array ? v : null;
  }
  async writeBytes(name: string, bytes: Uint8Array) {
    this.files.set(name, bytes);
  }
  describe() {
    return "memory";
  }
}

/**
 * Deterministic toy embedder: bag of character bigrams hashed into `dim`
 * buckets, normalised. Similar spellings get high cosine; good enough to
 * exercise the meaning pipeline without a model.
 */
export class HashEmbedder implements Embedder {
  readonly modelId = "test-hash";
  calls = 0;
  constructor(private dim = 64) {}
  async embed(texts: string[]): Promise<Float32Array[]> {
    this.calls++;
    return texts.map((t) => {
      const v = new Float32Array(this.dim);
      const s = ` ${t.toLowerCase()} `;
      for (let i = 0; i + 2 <= s.length; i++) {
        let h = 0;
        for (const ch of s.slice(i, i + 2))
          h = (h * 31 + ch.charCodeAt(0)) >>> 0;
        v[h % this.dim] += 1;
      }
      const n = Math.hypot(...v) || 1;
      return v.map((x) => x / n);
    });
  }
  async dispose() {}
}
