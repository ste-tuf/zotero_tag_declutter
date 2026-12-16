import type { TagAssignment, TagMeta, ZoteroTagType } from "../model/types";
import type { ItemTagChange } from "../ports";

/** [itemID, itemKey, type] */
export type ItemRef = [number, string, ZoteroTagType];

/** What one History entry did to one tag, item by item. */
export interface TagDiff {
  tag: string;
  added: ItemRef[];
  removed: ItemRef[];
}

/** Plugin data touched by the change; `null` = key did not exist. */
export interface MetaSnapshot {
  tagMeta: Record<string, TagMeta | null>;
  synonyms: Record<string, string[] | null>;
}

export type HistoryKind = "rename" | "merge" | "delete" | "renameMany" | "undo";

export interface HistoryEntry {
  id: string;
  /** ISO time. */
  at: string;
  kind: HistoryKind;
  /** One line for the UI, e.g. `Merged "hiv", "HIV infection" into "HIV"`. */
  summary: string;
  /** Tags the operation read and wrote. */
  tags: string[];
  diffs: TagDiff[];
  metaBefore: MetaSnapshot;
  metaAfter: MetaSnapshot;
  /** Set when undone. */
  undoneAt?: string;
  /** Id of the entry that undid this one. */
  undoneBy?: string;
  /** For kind "undo": the entry it undid. */
  undoOf?: string;
}

/** Per tag: itemID -> [key, type]. */
export type TagSnapshot = Map<string, Map<number, [string, ZoteroTagType]>>;

export function snapshot(
  assignments: TagAssignment[],
  tags: Iterable<string>,
): TagSnapshot {
  const snap: TagSnapshot = new Map();
  for (const t of tags) snap.set(t, new Map());
  for (const a of assignments) {
    const m = snap.get(a.tag);
    if (m) m.set(a.itemID, [a.itemKey, a.type]);
  }
  return snap;
}

export function diffSnapshots(
  before: TagSnapshot,
  after: TagSnapshot,
): TagDiff[] {
  const tags = new Set([...before.keys(), ...after.keys()]);
  const out: TagDiff[] = [];
  for (const tag of tags) {
    const b = before.get(tag) ?? new Map();
    const a = after.get(tag) ?? new Map();
    const added: ItemRef[] = [];
    const removed: ItemRef[] = [];
    for (const [id, [key, type]] of b) {
      const now = a.get(id);
      if (!now) removed.push([id, key, type]);
      else if (now[1] !== type) {
        removed.push([id, key, type]);
        added.push([id, now[0], now[1]]);
      }
    }
    for (const [id, [key, type]] of a)
      if (!b.has(id)) added.push([id, key, type]);
    if (added.length || removed.length) out.push({ tag, added, removed });
  }
  return out;
}

/** Item edits that reverse `diffs`: drop what was added, restore what was removed. */
export function inverseChanges(diffs: TagDiff[]): ItemTagChange[] {
  const byItem = new Map<number, ItemTagChange>();
  const get = (id: number, key: string) => {
    let c = byItem.get(id);
    if (!c)
      byItem.set(id, (c = { itemID: id, itemKey: key, add: [], remove: [] }));
    return c;
  };
  for (const d of diffs) {
    for (const [id, key] of d.added) get(id, key).remove.push(d.tag);
    for (const [id, key, type] of d.removed)
      get(id, key).add.push({ tag: d.tag, type });
  }
  // A type change is remove+add of the same tag: keep only the add, which
  // the adapter applies as "set type".
  for (const c of byItem.values()) {
    const adding = new Set(c.add.map((a) => a.tag));
    c.remove = c.remove.filter((t) => !adding.has(t));
  }
  return [...byItem.values()];
}

export interface UndoConflict {
  tag: string;
  itemID: number;
  problem: "added tag no longer on item" | "removed tag is back on item";
}

/**
 * Compare the current state with what the entry left behind. Conflicts mean
 * something changed since (another edit, a sync from another device).
 * Undo still applies; conflicts are reported so the UI can warn first.
 */
export function findUndoConflicts(
  diffs: TagDiff[],
  current: TagSnapshot,
): UndoConflict[] {
  const out: UndoConflict[] = [];
  for (const d of diffs) {
    const now = current.get(d.tag) ?? new Map();
    const addedIds = new Set(d.added.map(([id]) => id));
    for (const [id] of d.added) {
      if (!now.has(id))
        out.push({
          tag: d.tag,
          itemID: id,
          problem: "added tag no longer on item",
        });
    }
    for (const [id] of d.removed) {
      if (!addedIds.has(id) && now.has(id)) {
        out.push({
          tag: d.tag,
          itemID: id,
          problem: "removed tag is back on item",
        });
      }
    }
  }
  return out;
}

export function countItems(diffs: TagDiff[]): number {
  const ids = new Set<number>();
  for (const d of diffs) {
    d.added.forEach(([id]) => ids.add(id));
    d.removed.forEach(([id]) => ids.add(id));
  }
  return ids.size;
}
