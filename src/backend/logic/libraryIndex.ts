import type { TagAssignment, ZoteroTagType } from "../model/types";

export interface IndexedTag {
  name: string;
  /** Items (trash excluded). */
  items: Set<number>;
  /** Items in the trash that also carry the tag. */
  trashedItems: Set<number>;
  zoteroTypes: Set<ZoteroTagType>;
}

/**
 * In-memory index of the Library's tags, rebuilt from one read of Zotero.
 * Read-only: changes go through Zotero, then the index is rebuilt.
 */
export class LibraryIndex {
  readonly tags = new Map<string, IndexedTag>();
  readonly itemTags = new Map<number, Set<string>>();
  readonly itemKeys = new Map<number, string>();
  readonly builtAt = Date.now();

  constructor(
    assignments: Iterable<TagAssignment>,
    allTagNames: Iterable<string> = [],
  ) {
    for (const name of allTagNames) this.ensure(name);
    for (const a of assignments) {
      const t = this.ensure(a.tag);
      t.zoteroTypes.add(a.type);
      this.itemKeys.set(a.itemID, a.itemKey);
      if (a.inTrash) {
        t.trashedItems.add(a.itemID);
        continue;
      }
      t.items.add(a.itemID);
      let set = this.itemTags.get(a.itemID);
      if (!set) this.itemTags.set(a.itemID, (set = new Set()));
      set.add(a.tag);
    }
  }

  private ensure(name: string): IndexedTag {
    let t = this.tags.get(name);
    if (!t) {
      t = {
        name,
        items: new Set(),
        trashedItems: new Set(),
        zoteroTypes: new Set(),
      };
      this.tags.set(name, t);
    }
    return t;
  }

  has(name: string): boolean {
    return this.tags.has(name);
  }

  count(name: string): number {
    return this.tags.get(name)?.items.size ?? 0;
  }

  names(): string[] {
    return [...this.tags.keys()];
  }
}
