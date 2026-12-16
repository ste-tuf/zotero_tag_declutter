import {
  buildHierarchy,
  buildTagViews,
  knownPrefixes,
  resolveCategory,
  tooDeep,
  withDescendants,
  likelyImportedReasons,
  validateRule,
} from "./logic/categorize";
import {
  countItems,
  diffSnapshots,
  findUndoConflicts,
  inverseChanges,
  snapshot,
  type HistoryEntry,
  type HistoryKind,
  type MetaSnapshot,
  type UndoConflict,
} from "./logic/history";
import { LibraryIndex } from "./logic/libraryIndex";
import {
  editSimilarity,
  normalizeKey,
  pairKey,
  textForEmbedding,
  titleCase,
} from "./logic/text";
import {
  clonePluginData,
  defaultPluginData,
  newId,
  parsePluginData,
  PluginDataError,
} from "./model/pluginData";
import type {
  CategoryRule,
  HierarchyNode,
  PluginData,
  Project,
  TagCategory,
  TagMeta,
  TagQuery,
  TagView,
} from "./model/types";
import type {
  CollectionInfo,
  Embedder,
  ItemSummary,
  LibraryPort,
  StoragePort,
} from "./ports";
import { VectorCache } from "./similarity/vectorCache";
import {
  cooccurrencePairs,
  meaningPairs,
  nearest,
  spellingPairs,
  type CooccurrenceOptions,
  type MeaningOptions,
  type PairMap,
  type SpellingOptions,
  type WorkControl,
} from "./similarity/signals";
import {
  addSynonymPairs,
  groupPairs,
  suggestLabel,
  type SimilarGroup,
} from "./similarity/suggest";

export const DATA_FILE = "data.json";
export const HISTORY_FILE = "history.json";

export type ChangeKind = "library" | "data" | "history" | "embedding";
export type ChangeListener = (kind: ChangeKind) => void;

/** A change refused because it would merge or delete a Protected Category tag. */
export class ProtectedTagError extends Error {
  constructor(
    public tags: string[],
    action: string,
  ) {
    super(
      `Cannot ${action} protected tag${tags.length > 1 ? "s" : ""}: ${tags.join(", ")}`,
    );
    this.name = "ProtectedTagError";
  }
}

/** Undo refused because the Library changed since; retry with `force`. */
export class UndoConflictError extends Error {
  constructor(
    public conflicts: UndoConflict[],
    public laterEntries: HistoryEntry[],
  ) {
    super(
      `The tags changed since this entry (${conflicts.length} item conflicts, ${laterEntries.length} later changes)`,
    );
    this.name = "UndoConflictError";
  }
}

export interface ChangePreview {
  /** Items whose tags would change. */
  itemCount: number;
  /** Tags that would be refused, and why. */
  blocked: { tag: string; reason: string }[];
  warnings: string[];
}

export interface FindSimilarOptions {
  signals?: { spelling?: boolean; meaning?: boolean; cooccurrence?: boolean };
  /** Only consider these tags (default: whole Library). */
  tags?: string[];
  /** Only tags in these categories (`null` = uncategorised). */
  categoryIds?: (string | null)[];
  /** Only tags of this Project (`null` = whole Library tags). */
  projectId?: string | null;
  /**
   * Meaning is O(n²) in tags. "non-imported" (default) skips the builtin
   * Imported category; "all" embeds everything in scope.
   */
  meaningScope?: "non-imported" | "all";
  spelling?: SpellingOptions;
  meaning?: MeaningOptions;
  cooccurrence?: CooccurrenceOptions;
  minScore?: number;
  maxGroupSize?: number;
}

export interface Stats {
  tags: number;
  byCategory: Record<string, number>;
  uncategorised: number;
  /** Tags with the "likely Imported" warning that are not in the Imported category. */
  likelyImportedOutsideImported: number;
  unused: number;
}

export interface EmbeddingStatus {
  available: boolean;
  modelId: string | null;
  cachedVectors: number;
  lastError: string | null;
}

/** Is the tag in this category? `null` = in no category. */
function inCategory(v: TagView, categoryId: string | null): boolean {
  return categoryId === null
    ? v.categoryIds.length === 0
    : v.categoryIds.includes(categoryId);
}

export class TagDeclutterService {
  private data: PluginData = defaultPluginData();
  private history: HistoryEntry[] = [];
  private index = new LibraryIndex([]);
  private views = new Map<string, TagView>();
  private listeners = new Set<ChangeListener>();
  private queue: Promise<unknown> = Promise.resolve();
  private embedder: Embedder | null = null;
  private vectors: VectorCache | null = null;
  private embeddingError: string | null = null;
  private loaded = false;

  constructor(
    private library: LibraryPort,
    private storage: StoragePort,
  ) {}

  // =========================================================================
  // Lifecycle and events
  // =========================================================================

  /** Load plugin data and History, then read the Library. */
  async init(): Promise<void> {
    const raw = await this.storage.readText(DATA_FILE);
    if (raw) {
      try {
        this.data = parsePluginData(JSON.parse(raw));
      } catch (e) {
        // keep the broken file for the user; start from defaults
        await this.storage.writeText(`${DATA_FILE}.broken-${Date.now()}`, raw);
        this.data = defaultPluginData();
        throw new PluginDataError(
          `Could not read ${DATA_FILE}, defaults loaded: ${(e as Error).message}`,
        );
      }
    } else {
      await this.saveData();
    }
    const hist = await this.storage.readText(HISTORY_FILE);
    if (hist) {
      try {
        this.history = JSON.parse(hist) as HistoryEntry[];
      } catch {
        await this.storage.writeText(
          `${HISTORY_FILE}.broken-${Date.now()}`,
          hist,
        );
        this.history = [];
      }
    }
    this.loaded = true;
    await this.refresh();
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  /** Subscribe to changes; returns the unsubscribe function. */
  onChange(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(kind: ChangeKind) {
    for (const l of this.listeners) {
      try {
        l(kind);
      } catch (e) {
        // a broken UI listener must not break the backend
        console.error(e);
      }
    }
  }

  /** Run writes one at a time. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Re-read the Library from Zotero. Called by the notifier too. */
  async refresh(): Promise<void> {
    const [assignments, names] = await Promise.all([
      this.library.readAssignments(),
      this.library.readTagNames(),
    ]);
    this.index = new LibraryIndex(assignments, names);
    this.rebuildViews();
    this.emit("library");
  }

  private rebuildViews() {
    this.views = buildTagViews(this.data, this.index);
  }

  private async saveData() {
    await this.storage.writeText(DATA_FILE, JSON.stringify(this.data, null, 1));
  }

  private async saveHistory() {
    await this.storage.writeText(HISTORY_FILE, JSON.stringify(this.history));
  }

  /** Change plugin data (not Zotero), save, recompute views. */
  private async mutateData(fn: (d: PluginData) => void): Promise<void> {
    const next = clonePluginData(this.data);
    fn(next);
    this.data = next;
    await this.saveData();
    this.rebuildViews();
    this.emit("data");
  }

  storageLocation(): string {
    return this.storage.describe();
  }

  // =========================================================================
  // Reading
  // =========================================================================

  getTags(q: TagQuery = {}): TagView[] {
    const text = q.text?.toLowerCase();
    let out = [...this.views.values()].filter((v) => {
      if (text && !v.name.toLowerCase().includes(text)) return false;
      if (q.categoryId !== undefined && !inCategory(v, q.categoryId))
        return false;
      if (q.projectId !== undefined && v.projectId !== q.projectId)
        return false;
      if (
        q.likelyImported !== undefined &&
        q.likelyImported !== v.likelyImportedReasons.length > 0
      )
        return false;
      if (q.minItems !== undefined && v.itemCount < q.minItems) return false;
      return true;
    });
    out =
      q.sort === "count"
        ? out.sort(
            (a, b) => b.itemCount - a.itemCount || a.name.localeCompare(b.name),
          )
        : out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  }

  /** The tag's categories as one comparable string. */
  private categoryKey(name: string): string {
    return (this.views.get(name)?.categoryIds ?? []).join("\n");
  }

  getTag(name: string): TagView | undefined {
    return this.views.get(name);
  }

  getStats(): Stats {
    const importedIds = new Set(
      this.data.categories
        .filter((c) => c.builtin === "imported")
        .map((c) => c.id),
    );
    const s: Stats = {
      tags: 0,
      byCategory: {},
      uncategorised: 0,
      likelyImportedOutsideImported: 0,
      unused: 0,
    };
    for (const c of this.data.categories) s.byCategory[c.id] = 0;
    for (const v of this.views.values()) {
      s.tags++;
      for (const id of v.categoryIds)
        s.byCategory[id] = (s.byCategory[id] ?? 0) + 1;
      if (!v.categoryIds.length) s.uncategorised++;
      if (
        v.likelyImportedReasons.length &&
        !v.categoryIds.some((id) => importedIds.has(id))
      ) {
        s.likelyImportedOutsideImported++;
      }
      if (v.itemCount === 0) s.unused++;
    }
    return s;
  }

  getHierarchy(opts?: { onlyWithChildren?: boolean }): HierarchyNode[] {
    return buildHierarchy(this.views, opts);
  }

  /** Items carrying a tag (trash excluded), with titles. */
  async getTagItems(name: string, limit = 500): Promise<ItemSummary[]> {
    const ids = [...(this.index.tags.get(name)?.items ?? [])].slice(0, limit);
    return this.library.describeItems(ids);
  }

  /** Other tags most often on the same items as `name`. */
  getCooccurring(name: string, limit = 20): { tag: string; shared: number }[] {
    const items = this.index.tags.get(name)?.items;
    if (!items) return [];
    const counts = new Map<string, number>();
    for (const id of items) {
      for (const t of this.index.itemTags.get(id) ?? []) {
        if (t !== name) counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
    return [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([tag, shared]) => ({ tag, shared }));
  }

  getCategories(): TagCategory[] {
    return structuredCloneSafe(this.data.categories);
  }
  getRules(): CategoryRule[] {
    return structuredCloneSafe(this.data.rules);
  }
  getProjects(): Project[] {
    return structuredCloneSafe(this.data.projects);
  }
  getSynonyms(): Record<string, string[]> {
    return structuredCloneSafe(this.data.synonyms);
  }
  getSettings(): PluginData["settings"] {
    return structuredCloneSafe(this.data.settings);
  }
  getCollections(): Promise<CollectionInfo[]> {
    return this.library.listCollections();
  }

  /** Tags used on the items of a collection, for building a Project. */
  async getCollectionTags(
    collectionKey: string,
    recursive = true,
  ): Promise<
    { tag: string; itemsInCollection: number; itemsInLibrary: number }[]
  > {
    const ids = await this.library.collectionItemIDs(collectionKey, recursive);
    const counts = new Map<string, number>();
    for (const id of ids) {
      for (const t of this.index.itemTags.get(id) ?? [])
        counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return [...counts]
      .map(([tag, n]) => ({
        tag,
        itemsInCollection: n,
        itemsInLibrary: this.index.count(tag),
      }))
      .sort((a, b) => b.itemsInCollection - a.itemsInCollection);
  }

  // =========================================================================
  // Categories and rules (plugin data only)
  // =========================================================================

  async createCategory(
    input: Omit<TagCategory, "id" | "builtin">,
  ): Promise<TagCategory> {
    if (!input.name.trim()) throw new Error("A category needs a name");
    const cat: TagCategory = {
      ...input,
      name: input.name.trim(),
      id: newId("cat"),
    };
    await this.mutateData((d) => {
      d.categories.push(cat);
      // A Category Prefix is a rule (ADR 0002)
      if (cat.prefix) {
        d.rules.unshift({
          id: newId("rule"),
          categoryId: cat.id,
          kind: "prefix",
          pattern: cat.prefix,
          caseSensitive: true,
          enabled: true,
        });
      }
    });
    return cat;
  }

  async updateCategory(
    id: string,
    patch: Partial<Omit<TagCategory, "id" | "builtin">>,
  ): Promise<void> {
    await this.mutateData((d) => {
      const c = d.categories.find((x) => x.id === id);
      if (!c) throw new Error(`Unknown category ${id}`);
      Object.assign(c, patch);
    });
  }

  /** Deletes the category, its rules and manual assignments to it. */
  async deleteCategory(id: string): Promise<void> {
    await this.mutateData((d) => {
      d.categories = d.categories.filter((c) => c.id !== id);
      d.rules = d.rules.filter((r) => r.categoryId !== id);
      for (const [tag, m] of Object.entries(d.tagMeta)) {
        if (!m.categoryIds?.includes(id)) continue;
        m.categoryIds = m.categoryIds.filter((c) => c !== id);
        if (!m.categoryIds.length) {
          delete m.categoryIds;
          cleanMeta(d, tag);
        }
      }
    });
  }

  async reorderCategories(ids: string[]): Promise<void> {
    await this.mutateData((d) => {
      const pos = new Map(ids.map((id, i) => [id, i]));
      d.categories.sort(
        (a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9),
      );
    });
  }

  async createRule(input: Omit<CategoryRule, "id">): Promise<CategoryRule> {
    validateRule(input);
    if (!this.data.categories.some((c) => c.id === input.categoryId)) {
      throw new Error(`Unknown category ${input.categoryId}`);
    }
    const rule: CategoryRule = { ...input, id: newId("rule") };
    await this.mutateData((d) => d.rules.push(rule));
    return rule;
  }

  async updateRule(
    id: string,
    patch: Partial<Omit<CategoryRule, "id">>,
  ): Promise<void> {
    const current = this.data.rules.find((r) => r.id === id);
    if (!current) throw new Error(`Unknown rule ${id}`);
    validateRule({ ...current, ...patch });
    await this.mutateData((d) =>
      Object.assign(
        d.rules.find((r) => r.id === id)!,
        patch,
      ),
    );
  }

  async deleteRule(id: string): Promise<void> {
    await this.mutateData((d) => {
      d.rules = d.rules.filter((r) => r.id !== id);
    });
  }

  /** Rules are tried in this order; first match wins. */
  async reorderRules(ids: string[]): Promise<void> {
    await this.mutateData((d) => {
      const pos = new Map(ids.map((id, i) => [id, i]));
      d.rules.sort((a, b) => (pos.get(a.id) ?? 1e9) - (pos.get(b.id) ?? 1e9));
    });
  }

  /**
   * Tags a rule would match, and those whose category it would change given
   * the current rule order (it is tested as if appended last unless `id` is
   * an existing rule).
   */
  previewRule(rule: Omit<CategoryRule, "id"> & { id?: string }): {
    matches: string[];
    wouldChange: string[];
  } {
    validateRule(rule);
    const trial = clonePluginData(this.data);
    const full: CategoryRule = {
      ...rule,
      id: rule.id ?? "__preview__",
      enabled: true,
    };
    const at = trial.rules.findIndex((r) => r.id === full.id);
    if (at >= 0) trial.rules[at] = full;
    else trial.rules.push(full);
    const matches: string[] = [];
    const wouldChange: string[] = [];
    for (const t of this.index.tags.values()) {
      const reasons = likelyImportedReasons(
        t.name,
        this.data.settings.connectingWords,
      );
      const ctx = {
        zoteroTypes: t.zoteroTypes,
        likelyImported: reasons.length > 0,
      };
      const soloRules = { ...trial, rules: [full], tagMeta: {} };
      if (resolveCategory(soloRules, t.name, ctx).categoryIds.length)
        matches.push(t.name);
      const after = resolveCategory(trial, t.name, ctx).categoryIds;
      if (after.join("\n") !== this.categoryKey(t.name))
        wouldChange.push(t.name);
    }
    return { matches: matches.sort(), wouldChange: wouldChange.sort() };
  }

  /**
   * Manual Tag Categories: the tag's full list, which wins over every rule.
   * `[]` = "no category".
   */
  async assignCategory(tags: string[], categoryIds: string[]): Promise<void> {
    for (const id of categoryIds)
      if (!this.data.categories.some((c) => c.id === id))
        throw new Error(`Unknown category ${id}`);
    await this.mutateData((d) =>
      tags.forEach((t) => setMeta(d, t, { categoryIds: [...categoryIds] })),
    );
  }

  /** Remove the manual category, so rules apply again. */
  async clearManualCategory(tags: string[]): Promise<void> {
    await this.mutateData((d) =>
      tags.forEach((t) => {
        if (d.tagMeta[t]) {
          delete d.tagMeta[t].categoryIds;
          cleanMeta(d, t);
        }
      }),
    );
  }

  async updateSettings(patch: Partial<PluginData["settings"]>): Promise<void> {
    await this.mutateData((d) => Object.assign(d.settings, patch));
  }

  // =========================================================================
  // Projects, Parent Tags, notes (plugin data only)
  // =========================================================================

  async createProject(input: Omit<Project, "id">): Promise<Project> {
    if (!input.name.trim()) throw new Error("A project needs a name");
    const p: Project = { ...input, name: input.name.trim(), id: newId("proj") };
    await this.mutateData((d) => d.projects.push(p));
    return p;
  }

  async updateProject(
    id: string,
    patch: Partial<Omit<Project, "id">>,
  ): Promise<void> {
    await this.mutateData((d) => {
      const p = d.projects.find((x) => x.id === id);
      if (!p) throw new Error(`Unknown project ${id}`);
      Object.assign(p, patch);
    });
  }

  async deleteProject(id: string): Promise<void> {
    await this.mutateData((d) => {
      d.projects = d.projects.filter((p) => p.id !== id);
      for (const [tag, m] of Object.entries(d.tagMeta)) {
        if (m.projectId === id) {
          delete m.projectId;
          cleanMeta(d, tag);
        }
      }
    });
  }

  /** A tag belongs to at most one Project; `null` = whole Library. */
  async assignProject(tags: string[], projectId: string | null): Promise<void> {
    if (projectId && !this.data.projects.some((p) => p.id === projectId)) {
      throw new Error(`Unknown project ${projectId}`);
    }
    await this.mutateData((d) =>
      tags.forEach((t) => setMeta(d, t, { projectId })),
    );
  }

  async clearManualProject(tags: string[]): Promise<void> {
    await this.mutateData((d) =>
      tags.forEach((t) => {
        if (d.tagMeta[t]) {
          delete d.tagMeta[t].projectId;
          cleanMeta(d, t);
        }
      }),
    );
  }

  /**
   * Parent Tag is the `/` path in the name (ADR 0005): giving `adherence` the
   * parent `HIV/PrEP` renames it `HIV/PrEP/adherence`; `null` keeps only the
   * last segment. A rename, so it is in History and can be undone.
   */
  setParent(tag: string, parent: string | null): Promise<HistoryEntry> {
    if (parent === tag || parent?.startsWith(tag + "/"))
      return Promise.reject(
        new Error(`"${parent}" is below "${tag}": that would make a loop`),
      );
    const leaf = tag.slice(tag.lastIndexOf("/") + 1);
    return this.rename(tag, parent ? `${parent}/${leaf}` : leaf);
  }

  async setNote(tag: string, note: string): Promise<void> {
    await this.mutateData((d) => {
      if (note) setMeta(d, tag, { note });
      else if (d.tagMeta[tag]) {
        delete d.tagMeta[tag].note;
        cleanMeta(d, tag);
      }
    });
  }

  async removeSynonym(label: string, former: string): Promise<void> {
    await this.mutateData((d) => {
      d.synonyms[label] = (d.synonyms[label] ?? []).filter((s) => s !== former);
      if (!d.synonyms[label].length) delete d.synonyms[label];
    });
  }

  // =========================================================================
  // Changes to Zotero tags (recorded in History)
  // =========================================================================

  private protectedAmong(tags: string[]): string[] {
    return tags.filter((t) => this.views.get(t)?.protected);
  }

  /** Title Case Preferred Label for a set of tags (most used spelling). */
  suggestPreferredLabel(tags: string[]): string {
    return suggestLabel(
      tags,
      (t) => this.index.count(t),
      this.data.settings.titleCaseSmallWords,
      knownPrefixes(this.data),
    );
  }

  titleCase(tag: string): string {
    return titleCase(
      tag,
      this.data.settings.titleCaseSmallWords,
      knownPrefixes(this.data),
    );
  }

  previewMerge(sources: string[], label: string): ChangePreview {
    const blocked: ChangePreview["blocked"] = [];
    const warnings: string[] = [];
    for (const t of this.protectedAmong([...sources, label])) {
      blocked.push({ tag: t, reason: "protected category: cannot be merged" });
    }
    for (const s of sources)
      if (!this.index.has(s)) blocked.push({ tag: s, reason: "tag not found" });
    if (!label.trim())
      blocked.push({ tag: label, reason: "empty Preferred Label" });
    const deep = tooDeep(label);
    if (deep) blocked.push({ tag: label, reason: deep });
    for (const [o, n] of this.mergedChildren(sources, label)) {
      const d = tooDeep(n);
      if (d) blocked.push({ tag: o, reason: `"${n}": ${d}` });
    }
    const projects = new Set(
      [...sources, label].map((t) => this.views.get(t)?.projectId ?? null),
    );
    if (projects.size > 1)
      warnings.push(
        "the tags belong to different Projects; the Preferred Label keeps one",
      );
    const cats = new Set(
      [...sources, label].map((t) => this.categoryKey(t)),
    );
    if (cats.size > 1) warnings.push("the tags are in different categories");
    const items = new Set<number>();
    for (const s of sources)
      if (s !== label)
        this.index.tags.get(s)?.items.forEach((i) => items.add(i));
    return { itemCount: items.size, blocked, warnings };
  }

  /**
   * Merge: replace `sources` by `label` on every item. `label` may be one of
   * the sources or a new name. Former names become Synonyms of the label.
   */
  merge(sources: string[], label: string): Promise<HistoryEntry> {
    return this.exclusive(async () => {
      label = label.trim();
      const uniq = [...new Set(sources)];
      const pre = this.previewMerge(uniq, label);
      const prot = pre.blocked
        .filter((b) => b.reason.startsWith("protected"))
        .map((b) => b.tag);
      if (prot.length) throw new ProtectedTagError(prot, "merge");
      if (pre.blocked.length)
        throw new Error(
          pre.blocked.map((b) => `${b.tag}: ${b.reason}`).join("; "),
        );
      const renamed = uniq.filter((s) => s !== label);
      if (!renamed.length) throw new Error("Nothing to merge");
      const children = this.mergedChildren(renamed, label);

      return this.recordChange({
        kind: "merge",
        summary: `Merged ${renamed.map((s) => `"${s}"`).join(", ")} into "${label}"`,
        tags: [...renamed, label, ...children.flat()],
        write: async () => {
          for (const s of renamed) await this.library.renameTag(s, label);
          for (const [o, n] of children) await this.library.renameTag(o, n);
        },
        meta: (d) => {
          // label keeps its own meta, else takes the first source's
          const merged: TagMeta = { ...(d.tagMeta[label] ?? {}) };
          for (const s of renamed) {
            const m = d.tagMeta[s];
            if (!m) continue;
            for (const k of Object.keys(m) as (keyof TagMeta)[]) {
              if (merged[k] === undefined)
                (merged as Record<string, unknown>)[k] = m[k];
            }
            delete d.tagMeta[s];
          }
          if (merged.parent && renamed.includes(merged.parent))
            delete merged.parent;
          if (Object.keys(merged).length) d.tagMeta[label] = merged;
          else delete d.tagMeta[label];
          this.reparentChildren(d, renamed, label);
          const syn = new Set(d.synonyms[label] ?? []);
          for (const s of renamed) {
            syn.add(s);
            (d.synonyms[s] ?? []).forEach((x) => syn.add(x));
            delete d.synonyms[s];
          }
          syn.delete(label);
          d.synonyms[label] = [...syn].sort();
          this.moveMeta(d, children);
        },
      });
    });
  }

  previewRename(oldName: string, newName: string): ChangePreview {
    const blocked: ChangePreview["blocked"] = [];
    if (!this.index.has(oldName))
      blocked.push({ tag: oldName, reason: "tag not found" });
    if (!newName.trim()) blocked.push({ tag: newName, reason: "empty name" });
    const deep = tooDeep(newName);
    if (deep) blocked.push({ tag: newName, reason: deep });
    if (newName !== oldName && this.index.has(newName)) {
      blocked.push({
        tag: newName,
        reason: "a tag with this name exists: use Merge",
      });
    }
    return { itemCount: this.index.count(oldName), blocked, warnings: [] };
  }

  /** Rename one tag. Allowed for Protected tags. Refuses an existing name. */
  rename(oldName: string, newName: string): Promise<HistoryEntry> {
    return this.renameMany([[oldName, newName]]);
  }

  previewRenameMany(pairs: [string, string][]): ChangePreview {
    pairs = withDescendants(pairs, this.index.tags.keys());
    const blocked: ChangePreview["blocked"] = [];
    const targets = new Map<string, string>();
    const sources = new Set(pairs.map(([o]) => o));
    const items = new Set<number>();
    for (const [o, n] of pairs) {
      if (!this.index.has(o)) blocked.push({ tag: o, reason: "tag not found" });
      if (!n.trim()) blocked.push({ tag: o, reason: "empty name" });
      const deep = tooDeep(n);
      if (deep) blocked.push({ tag: o, reason: `"${n}": ${deep}` });
      if (n !== o && this.index.has(n) && !sources.has(n)) {
        blocked.push({ tag: o, reason: `"${n}" exists: use Merge` });
      }
      if (targets.has(n))
        blocked.push({
          tag: o,
          reason: `same new name as "${targets.get(n)}"`,
        });
      targets.set(n, o);
      this.index.tags.get(o)?.items.forEach((i) => items.add(i));
    }
    return { itemCount: items.size, blocked, warnings: [] };
  }

  /** Rename several tags as one History entry (prefixing, Title Case...). */
  renameMany(pairs: [string, string][]): Promise<HistoryEntry> {
    return this.exclusive(async () => {
      pairs = pairs
        .map(([o, n]) => [o, n.trim()] as [string, string])
        .filter(([o, n]) => o !== n);
      if (!pairs.length) throw new Error("Nothing to rename");
      pairs = withDescendants(pairs, this.index.tags.keys());
      const pre = this.previewRenameMany(pairs);
      if (pre.blocked.length)
        throw new Error(
          pre.blocked.map((b) => `${b.tag}: ${b.reason}`).join("; "),
        );
      // A chain like a->b, b->c must run b->c first; a cycle cannot run.
      const ordered = orderRenames(pairs);
      return this.recordChange({
        kind: pairs.length === 1 ? "rename" : "renameMany",
        summary:
          pairs.length === 1
            ? `Renamed "${pairs[0][0]}" to "${pairs[0][1]}"`
            : `Renamed ${pairs.length} tags`,
        tags: pairs.flat(),
        write: async () => {
          for (const [o, n] of ordered) await this.library.renameTag(o, n);
        },
        meta: (d) => this.moveMeta(d, pairs),
      });
    });
  }

  /** Add a category's prefix to tags (`HIV` -> `#HIV`). */
  applyCategoryPrefix(
    tags: string[],
    categoryId: string,
  ): Promise<HistoryEntry> {
    const cat = this.data.categories.find((c) => c.id === categoryId);
    if (!cat?.prefix)
      return Promise.reject(new Error("This category has no prefix"));
    const p = cat.prefix;
    return this.renameMany(
      tags.filter((t) => !t.startsWith(p)).map((t) => [t, p + t]),
    );
  }

  previewDelete(tags: string[]): ChangePreview {
    const blocked = this.protectedAmong(tags).map((tag) => ({
      tag,
      reason: "protected category: cannot be deleted",
    }));
    const items = new Set<number>();
    tags.forEach((t) =>
      this.index.tags.get(t)?.items.forEach((i) => items.add(i)),
    );
    return { itemCount: items.size, blocked, warnings: [] };
  }

  /** Remove tags from every item. Refused for Protected tags. */
  deleteTags(tags: string[]): Promise<HistoryEntry> {
    return this.exclusive(async () => {
      tags = [...new Set(tags)].filter((t) => this.index.has(t));
      if (!tags.length) throw new Error("Nothing to delete");
      const prot = this.protectedAmong(tags);
      if (prot.length) throw new ProtectedTagError(prot, "delete");
      return this.recordChange({
        kind: "delete",
        summary:
          tags.length === 1
            ? `Deleted "${tags[0]}"`
            : `Deleted ${tags.length} tags`,
        tags,
        write: () => this.library.deleteTags(tags),
        meta: (d) => tags.forEach((t) => delete d.tagMeta[t]),
      });
    });
  }

  /** Renamed tags take their metadata and Synonyms to the new name. */
  private moveMeta(d: PluginData, pairs: [string, string][]) {
    const moved = new Map<string, TagMeta>();
    for (const [o] of pairs) {
      if (d.tagMeta[o]) moved.set(o, d.tagMeta[o]);
      delete d.tagMeta[o];
    }
    for (const [o, n] of pairs) {
      if (moved.has(o)) d.tagMeta[n] = moved.get(o)!;
      if (d.synonyms[o]) {
        d.synonyms[n] = d.synonyms[o];
        delete d.synonyms[o];
      }
      this.reparentChildren(d, [o], n);
    }
  }

  /** The `/` descendants of `sources`, moved under `label`. */
  private mergedChildren(sources: string[], label: string): [string, string][] {
    const own = sources.filter((s) => s !== label);
    return withDescendants(
      own.map((s) => [s, label] as [string, string]),
      this.index.tags.keys(),
    ).slice(own.length);
  }

  /** Children whose Parent Tag was one of `from` now point to `to`. */
  private reparentChildren(d: PluginData, from: string[], to: string) {
    const fromSet = new Set(from);
    for (const v of this.views.values()) {
      if (
        v.parent &&
        fromSet.has(v.parent) &&
        !fromSet.has(v.name) &&
        v.name !== to
      ) {
        setMeta(d, v.name, { parent: to });
      }
    }
  }

  private captureMeta(d: PluginData, tags: string[]): MetaSnapshot {
    const snap: MetaSnapshot = { tagMeta: {}, synonyms: {} };
    // children's parents can change too: capture all metas that mention the tags
    const keys = new Set(tags);
    for (const [t, m] of Object.entries(d.tagMeta))
      if (m.parent && keys.has(m.parent)) keys.add(t);
    for (const v of this.views.values())
      if (v.parent && tags.includes(v.parent)) keys.add(v.name);
    for (const k of keys) {
      snap.tagMeta[k] = d.tagMeta[k] ? { ...d.tagMeta[k] } : null;
      snap.synonyms[k] = d.synonyms[k] ? [...d.synonyms[k]] : null;
    }
    return snap;
  }

  /**
   * Snapshot -> write through Zotero -> snapshot -> History entry. If the
   * write fails halfway, what did happen is still recorded (and undoable)
   * before the error is rethrown.
   */
  private async recordChange(op: {
    kind: HistoryKind;
    summary: string;
    tags: string[];
    write: () => Promise<void>;
    meta: (d: PluginData) => void;
  }): Promise<HistoryEntry> {
    const tags = [...new Set(op.tags)];
    const before = snapshot(await this.library.readAssignments(tags), tags);
    const metaBefore = this.captureMeta(this.data, tags);
    let failure: unknown = null;
    try {
      await op.write();
    } catch (e) {
      failure = e;
    }
    const after = snapshot(await this.library.readAssignments(tags), tags);
    const diffs = diffSnapshots(before, after);
    if (!failure) {
      const next = clonePluginData(this.data);
      op.meta(next);
      this.data = next;
      await this.saveData();
    }
    const entry: HistoryEntry = {
      id: newId("h"),
      at: new Date().toISOString(),
      kind: op.kind,
      summary: failure
        ? `${op.summary} (failed partway: ${(failure as Error).message})`
        : op.summary,
      tags,
      diffs,
      metaBefore,
      metaAfter: this.captureMeta(this.data, Object.keys(metaBefore.tagMeta)),
    };
    if (diffs.length || !failure) {
      this.history.push(entry);
      await this.saveHistory();
      this.emit("history");
    }
    await this.refresh();
    this.emit("data");
    if (failure) throw failure;
    return entry;
  }

  // =========================================================================
  // History and Undo
  // =========================================================================

  /** Newest first. */
  getHistory(): (Omit<HistoryEntry, "diffs" | "metaBefore" | "metaAfter"> & {
    itemCount: number;
  })[] {
    return [...this.history].reverse().map((e) => ({
      id: e.id,
      at: e.at,
      kind: e.kind,
      summary: e.summary,
      tags: e.tags,
      undoneAt: e.undoneAt,
      undoneBy: e.undoneBy,
      undoOf: e.undoOf,
      itemCount: countItems(e.diffs),
    }));
  }

  getHistoryEntry(id: string): HistoryEntry | undefined {
    return this.history.find((e) => e.id === id);
  }

  /** What Undo would run into: item conflicts and later changes to the same tags. */
  async previewUndo(id: string): Promise<{
    conflicts: UndoConflict[];
    laterEntries: HistoryEntry[];
    itemCount: number;
  }> {
    const e = this.requireUndoable(id);
    const tags = undoTags(e);
    const current = snapshot(await this.library.readAssignments(tags), tags);
    const pos = this.history.indexOf(e);
    const tagSet = new Set(tags);
    const laterEntries = this.history
      .slice(pos + 1)
      .filter(
        (l) =>
          !l.undoneAt && l.kind !== "undo" && l.tags.some((t) => tagSet.has(t)),
      );
    return {
      conflicts: findUndoConflicts(e.diffs, current),
      laterEntries,
      itemCount: countItems(e.diffs),
    };
  }

  private requireUndoable(id: string): HistoryEntry {
    const e = this.history.find((x) => x.id === id);
    if (!e) throw new Error(`Unknown History entry ${id}`);
    if (e.undoneAt) throw new Error("Already undone");
    if (e.kind === "undo")
      throw new Error(
        "An Undo cannot itself be undone; redo the change instead",
      );
    return e;
  }

  /**
   * Undo one entry: remove the tags it added, restore those it removed, and
   * restore the plugin data it changed. Refuses with UndoConflictError when
   * the Library changed since, unless `force`.
   */
  undo(id: string, opts: { force?: boolean } = {}): Promise<HistoryEntry> {
    return this.exclusive(async () => {
      const e = this.requireUndoable(id);
      const pre = await this.previewUndo(id);
      if (!opts.force && (pre.conflicts.length || pre.laterEntries.length)) {
        throw new UndoConflictError(pre.conflicts, pre.laterEntries);
      }
      const tags = undoTags(e);
      const undoEntry = await this.recordChange({
        kind: "undo",
        summary: `Undid: ${e.summary}`,
        tags,
        write: () => this.library.applyItemTagChanges(inverseChanges(e.diffs)),
        meta: (d) => {
          for (const [k, m] of Object.entries(e.metaBefore.tagMeta)) {
            if (m) d.tagMeta[k] = { ...m };
            else delete d.tagMeta[k];
          }
          for (const [k, s] of Object.entries(e.metaBefore.synonyms)) {
            if (s) d.synonyms[k] = [...s];
            else delete d.synonyms[k];
          }
        },
      });
      undoEntry.undoOf = e.id;
      e.undoneAt = undoEntry.at;
      e.undoneBy = undoEntry.id;
      await this.saveHistory();
      this.emit("history");
      return undoEntry;
    });
  }

  // =========================================================================
  // Similar Tags
  // =========================================================================

  /** Not the same meaning: never suggest this pair again. */
  async dismissSimilar(a: string, b: string): Promise<void> {
    const k = pairKey(a, b);
    if (this.data.dismissedPairs.includes(k)) return;
    await this.mutateData((d) => d.dismissedPairs.push(k));
  }

  /** Dismiss every pair inside a group. */
  async dismissGroup(tags: string[]): Promise<void> {
    await this.mutateData((d) => {
      const have = new Set(d.dismissedPairs);
      for (let i = 0; i < tags.length; i++)
        for (let j = i + 1; j < tags.length; j++) {
          const k = pairKey(tags[i], tags[j]);
          if (!have.has(k)) d.dismissedPairs.push(k);
        }
    });
  }

  async clearDismissed(): Promise<void> {
    await this.mutateData((d) => {
      d.dismissedPairs = [];
    });
  }

  private scopeTags(opts: FindSimilarOptions): string[] {
    let names = opts.tags ?? [...this.views.keys()];
    if (opts.categoryIds) {
      const cats = new Set(opts.categoryIds);
      names = names.filter((n) => {
        const ids = this.views.get(n)?.categoryIds ?? [];
        return ids.length ? ids.some((id) => cats.has(id)) : cats.has(null);
      });
    }
    if (opts.projectId !== undefined) {
      names = names.filter(
        (n) => (this.views.get(n)?.projectId ?? null) === opts.projectId,
      );
    }
    // Protected Category tags are never offered as Similar Tags
    return names.filter(
      (n) => this.views.has(n) && !this.views.get(n)!.protected,
    );
  }

  /**
   * Find Similar Tags. Runs in slices so the UI stays responsive; pass an
   * AbortSignal to cancel. Meaning is skipped (with no error) when no
   * embedder is configured.
   */
  async findSimilar(
    opts: FindSimilarOptions = {},
    ctl?: WorkControl,
  ): Promise<SimilarGroup[]> {
    const signals = {
      spelling: true,
      meaning: true,
      cooccurrence: true,
      ...opts.signals,
    };
    const names = this.scopeTags(opts);
    const pairs: PairMap = new Map();
    if (signals.spelling) await spellingPairs(names, pairs, opts.spelling, ctl);
    if (signals.cooccurrence)
      await cooccurrencePairs(this.index, names, pairs, opts.cooccurrence, ctl);
    if (signals.meaning && this.embedder) {
      const importedIds = new Set(
        this.data.categories
          .filter((c) => c.builtin === "imported")
          .map((c) => c.id),
      );
      const meaningNames =
        (opts.meaningScope ?? "non-imported") === "all"
          ? names
          : names.filter(
              (n) =>
                !(this.views.get(n)?.categoryIds ?? []).some((id) =>
                  importedIds.has(id),
                ),
            );
      const vecs = await this.vectorsFor(meaningNames, ctl);
      await meaningPairs(meaningNames, vecs, pairs, opts.meaning, ctl);
    }
    const existing = new Set(names);
    const synonymKeys = addSynonymPairs(pairs, this.data.synonyms, existing);
    return groupPairs(pairs, synonymKeys, {
      minScore: opts.minScore,
      maxGroupSize: opts.maxGroupSize,
      dismissed: new Set(this.data.dismissedPairs),
      counts: (t) => this.index.count(t),
      smallWords: this.data.settings.titleCaseSmallWords,
      knownPrefixes: knownPrefixes(this.data),
    });
  }

  /**
   * Tags close to one tag, for a detail pane: by spelling always, and by
   * meaning when an embedder is configured.
   */
  async similarTo(
    tag: string,
    k = 10,
  ): Promise<{
    bySpelling: { name: string; similarity: number }[];
    byMeaning: { name: string; cosine: number }[];
  }> {
    const key = normalizeKey(tag);
    const candidates = [...this.views.values()]
      .filter((v) => v.name !== tag && !v.protected)
      .map((v) => v.name);
    const bySpelling = candidates
      .map((name) => ({
        name,
        similarity: editSimilarity(key, normalizeKey(name)),
      }))
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, k);
    let byMeaning: { name: string; cosine: number }[] = [];
    if (this.embedder) {
      const vecs = await this.vectorsFor([tag, ...candidates]);
      byMeaning = nearest(vecs[0], candidates, vecs.slice(1), k);
    }
    return { bySpelling, byMeaning };
  }

  // =========================================================================
  // Embeddings
  // =========================================================================

  /** Plug in (or remove) the model used for meaning. Loads the vector cache. */
  async setEmbedder(embedder: Embedder | null): Promise<void> {
    if (this.embedder && this.embedder !== embedder)
      await this.embedder.dispose().catch(() => undefined);
    this.embedder = embedder;
    this.embeddingError = null;
    this.vectors = embedder
      ? await VectorCache.load(this.storage, embedder.modelId)
      : null;
    this.emit("embedding");
  }

  getEmbeddingStatus(): EmbeddingStatus {
    return {
      available: !!this.embedder,
      modelId: this.embedder?.modelId ?? null,
      cachedVectors: this.vectors?.size ?? 0,
      lastError: this.embeddingError,
    };
  }

  /** Embed a few texts now: checks the model works end to end. */
  async testEmbedder(
    texts = ["HIV infection", "infection à VIH", "pre-exposure prophylaxis"],
  ): Promise<{
    ms: number;
    dimension: number;
    cosines: number[][];
  }> {
    if (!this.embedder) throw new Error("No embedding model configured");
    const t0 = Date.now();
    try {
      const v = await this.embedder.embed(texts);
      const cos = v.map((a) =>
        v.map((b) => a.reduce((s, x, i) => s + x * b[i], 0)),
      );
      this.embeddingError = null;
      return {
        ms: Date.now() - t0,
        dimension: v[0]?.length ?? 0,
        cosines: cos,
      };
    } catch (e) {
      this.embeddingError = (e as Error).message;
      this.emit("embedding");
      throw e;
    }
  }

  private async vectorsFor(
    names: string[],
    ctl?: WorkControl,
  ): Promise<Float32Array[]> {
    if (!this.embedder || !this.vectors)
      throw new Error("No embedding model configured");
    const texts = names.map(textForEmbedding);
    const missing = [...new Set(texts.filter((t) => !this.vectors!.has(t)))];
    if (missing.length) {
      try {
        const batch = 64;
        for (let i = 0; i < missing.length; i += batch) {
          if (ctl?.signal?.aborted) throw new Error("Aborted");
          ctl?.onProgress?.("embedding", i, missing.length);
          const slice = missing.slice(i, i + batch);
          const vecs = await this.embedder.embed(slice);
          slice.forEach((t, j) => this.vectors!.set(t, vecs[j]));
        }
      } catch (e) {
        this.embeddingError = (e as Error).message;
        this.emit("embedding");
        throw e;
      } finally {
        await this.vectors.save();
      }
    }
    return texts.map((t) => this.vectors!.get(t)!);
  }

  // =========================================================================
  // Export / import of plugin data (ADR 0002: moving to another computer)
  // =========================================================================

  exportData(): string {
    return JSON.stringify(
      {
        format: "zotero-tag-declutter",
        exportedAt: new Date().toISOString(),
        data: this.data,
      },
      null,
      2,
    );
  }

  /**
   * Import plugin data. "replace" swaps everything; "merge" adds categories,
   * rules and projects by id, overlays tag metadata, unions Synonyms.
   */
  async importData(
    text: string,
    mode: "replace" | "merge" = "merge",
  ): Promise<void> {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new PluginDataError("Not a JSON file");
    }
    const payload =
      typeof json === "object" &&
      json &&
      (json as { format?: string }).format === "zotero-tag-declutter"
        ? (json as { data: unknown }).data
        : json;
    const incoming = parsePluginData(payload);
    await this.mutateData((d) => {
      if (mode === "replace") {
        Object.assign(d, incoming);
        return;
      }
      const byId = <T extends { id: string }>(cur: T[], add: T[]) => {
        const ids = new Set(cur.map((x) => x.id));
        return [...cur, ...add.filter((x) => !ids.has(x.id))];
      };
      d.categories = byId(d.categories, incoming.categories);
      d.rules = byId(d.rules, incoming.rules);
      d.projects = byId(d.projects, incoming.projects);
      for (const [t, m] of Object.entries(incoming.tagMeta))
        d.tagMeta[t] = { ...d.tagMeta[t], ...m };
      for (const [l, s] of Object.entries(incoming.synonyms)) {
        d.synonyms[l] = [...new Set([...(d.synonyms[l] ?? []), ...s])];
      }
      d.dismissedPairs = [
        ...new Set([...d.dismissedPairs, ...incoming.dismissedPairs]),
      ];
    });
  }

  /** Back to default categories and rules. Tag metadata and Synonyms are dropped too. */
  async resetData(): Promise<void> {
    await this.storage.writeText(
      `${DATA_FILE}.before-reset-${Date.now()}`,
      JSON.stringify(this.data),
    );
    await this.mutateData((d) => Object.assign(d, defaultPluginData()));
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function structuredCloneSafe<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function setMeta(d: PluginData, tag: string, patch: TagMeta) {
  d.tagMeta[tag] = { ...(d.tagMeta[tag] ?? {}), ...patch };
}

function cleanMeta(d: PluginData, tag: string) {
  const m = d.tagMeta[tag];
  if (m && Object.keys(m).length === 0) delete d.tagMeta[tag];
}

function undoTags(e: HistoryEntry): string[] {
  return [...new Set([...e.tags, ...e.diffs.map((d) => d.tag)])];
}

/**
 * Order renames so a target is free when used: for a->b, b->c run b->c
 * first. Throws on cycles (a->b, b->a), which need a temporary name.
 */
export function orderRenames(pairs: [string, string][]): [string, string][] {
  const bySource = new Map(pairs.map((p) => [p[0], p]));
  const done = new Set<string>();
  const visiting = new Set<string>();
  const out: [string, string][] = [];
  const visit = (src: string) => {
    if (done.has(src)) return;
    if (visiting.has(src))
      throw new Error(`Renames form a cycle through "${src}"`);
    visiting.add(src);
    const [, target] = bySource.get(src)!;
    if (bySource.has(target)) visit(target);
    visiting.delete(src);
    done.add(src);
    out.push(bySource.get(src)!);
  };
  pairs.forEach(([s]) => visit(s));
  return out;
}
