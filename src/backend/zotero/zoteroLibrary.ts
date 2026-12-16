import type { TagAssignment, ZoteroTagType } from "../model/types";
import type {
  CollectionInfo,
  ItemSummary,
  ItemTagChange,
  LibraryPort,
} from "../ports";

const CHUNK = 400; // SQLite parameter limit is 999

/**
 * The personal Library through Zotero's own API. Reads use read-only SQL for
 * speed (one query for ~100k tag rows); every write goes through
 * Zotero.Tags / Zotero.Item so it is synced like a change made by hand.
 */
export class ZoteroLibrary implements LibraryPort {
  readonly libraryID: number;

  constructor(libraryID = Zotero.Libraries.userLibraryID) {
    this.libraryID = libraryID;
  }

  async readAssignments(tagNames?: string[]): Promise<TagAssignment[]> {
    const base = `SELECT IT.itemID, I.key, T.name, IT.type,
        CASE WHEN DI.itemID IS NULL THEN 0 ELSE 1 END AS inTrash
      FROM itemTags IT
      JOIN tags T ON T.tagID = IT.tagID
      JOIN items I ON I.itemID = IT.itemID
      LEFT JOIN deletedItems DI ON DI.itemID = IT.itemID
      WHERE I.libraryID = ?`;
    const out: TagAssignment[] = [];
    const onRow = (row: any) => {
      out.push({
        itemID: row.getResultByIndex(0),
        itemKey: row.getResultByIndex(1),
        tag: row.getResultByIndex(2),
        type: row.getResultByIndex(3) as ZoteroTagType,
        inTrash: row.getResultByIndex(4) === 1,
      });
    };
    if (!tagNames) {
      await Zotero.DB.queryAsync(base, [this.libraryID], { onRow });
      return out;
    }
    for (let i = 0; i < tagNames.length; i += CHUNK) {
      const chunk = tagNames.slice(i, i + CHUNK);
      if (!chunk.length) continue;
      await Zotero.DB.queryAsync(
        `${base} AND T.name IN (${chunk.map(() => "?").join(",")})`,
        [this.libraryID, ...chunk],
        { onRow },
      );
    }
    return out;
  }

  async readTagNames(): Promise<string[]> {
    const names = new Set(
      (await Zotero.Tags.getAll(this.libraryID)).map((t) => t.tag),
    );
    // coloured tags show in the tag selector even with no items
    for (const name of Zotero.Tags.getColors(this.libraryID).keys())
      names.add(name);
    return [...names];
  }

  async renameTag(oldName: string, newName: string): Promise<void> {
    await Zotero.Tags.rename(this.libraryID, oldName, newName);
  }

  async deleteTags(names: string[]): Promise<void> {
    const ids = names
      .map((n) => Zotero.Tags.getID(n))
      .filter((id): id is number => typeof id === "number");
    if (!ids.length) return;
    // all types (manual and automatic)
    await Zotero.Tags.removeFromLibrary(
      this.libraryID,
      ids,
      () => undefined,
      undefined as unknown as number[],
    );
  }

  async applyItemTagChanges(changes: ItemTagChange[]): Promise<void> {
    for (let i = 0; i < changes.length; i += 50) {
      const chunk = changes.slice(i, i + 50);
      await Zotero.DB.executeTransaction(async () => {
        for (const c of chunk) {
          const item =
            ((await Zotero.Items.getAsync(c.itemID)) as Zotero.Item | false) ||
            ((await Zotero.Items.getByLibraryAndKeyAsync(
              this.libraryID,
              c.itemKey,
            )) as Zotero.Item | false);
          if (!item) continue; // item deleted since: nothing to restore on
          await item.loadAllData();
          const current = new Map(
            item.getTags().map((t) => [t.tag, t.type ?? 0]),
          );
          for (const tag of c.remove) item.removeTag(tag);
          for (const { tag, type } of c.add) {
            if (current.has(tag) && current.get(tag) !== type)
              item.removeTag(tag);
            item.addTag(tag, type);
          }
          if (item.hasChanged()) await item.save();
        }
      });
    }
  }

  async listCollections(): Promise<CollectionInfo[]> {
    return Zotero.Collections.getByLibrary(this.libraryID, true).map(
      (c: Zotero.Collection) => ({
        key: c.key,
        name: c.name,
        parentKey: (c.parentKey as string | false) || null,
      }),
    );
  }

  async collectionItemIDs(
    collectionKey: string,
    recursive: boolean,
  ): Promise<number[]> {
    const root = Zotero.Collections.getByLibraryAndKey(
      this.libraryID,
      collectionKey,
    ) as Zotero.Collection | false;
    if (!root) return [];
    const cols: Zotero.Collection[] = [root];
    if (recursive) {
      const all = Zotero.Collections.getByLibrary(
        this.libraryID,
        true,
      ) as Zotero.Collection[];
      const keys = new Set([collectionKey]);
      let grew = true;
      while (grew) {
        grew = false;
        for (const c of all) {
          if (
            c.parentKey &&
            keys.has(c.parentKey as string) &&
            !keys.has(c.key)
          ) {
            keys.add(c.key);
            cols.push(c);
            grew = true;
          }
        }
      }
    }
    const ids = new Set<number>();
    for (const c of cols)
      (c.getChildItems(true, false) as number[]).forEach((id) => ids.add(id));
    return [...ids];
  }

  async describeItems(itemIDs: number[]): Promise<ItemSummary[]> {
    if (!itemIDs.length) return [];
    const items = (await Zotero.Items.getAsync(itemIDs)) as Zotero.Item[];
    return items.filter(Boolean).map((item) => {
      const creators = item.isRegularItem() ? item.getCreators() : [];
      const first = creators[0]?.lastName ?? "";
      return {
        itemID: item.id,
        itemKey: item.key,
        title: item.getDisplayTitle(),
        creators: creators.length > 1 ? `${first} et al.` : first,
        year: item.isRegularItem()
          ? String(item.getField("date", true, true) ?? "").slice(0, 4)
          : "",
        itemType: Zotero.ItemTypes.getName(item.itemTypeID) as string,
      };
    });
  }
}
