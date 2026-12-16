/**
 * State of the tag browser (screen A, ADR 0004) and everything derived from
 * it, computed on the backend's data, never on rendered rows (ADR 0006).
 * Pure: it only calls the service's synchronous reads.
 */
import { MAX_LEVELS } from "../../backend/logic/categorize";
import { stripDiacritics } from "../../backend/logic/text";
import type { TagCategory, TagView } from "../../backend/model/types";
import type { ChangePreview, TagDeclutterService } from "../../backend/service";
import { buildRows, type Sort, type TagRow } from "./tagRows";

/** What the left pane has selected. */
export type Scope =
  | { kind: "all" }
  | { kind: "category"; id: string }
  | { kind: "none" }
  /** One first level of a category with "Show top level in sidebar". */
  | { kind: "top"; categoryId: string; top: string };

/** The filter chips of the toolbar. */
export type Chip = "all" | "unused" | "likelyImported";

export interface SidebarEntry {
  scope: Scope;
  label: string;
  count: number;
  color?: string;
  prefix?: string;
  protected?: boolean;
  /** A real category, so it has a context menu. */
  category?: TagCategory;
}

export interface SidebarSection {
  /** Category whose top levels these are. */
  category: TagCategory;
  entries: SidebarEntry[];
}

export function sameScope(a: Scope, b: Scope): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "category" && b.kind === "category") return a.id === b.id;
  if (a.kind === "top" && b.kind === "top")
    return a.categoryId === b.categoryId && a.top === b.top;
  return true;
}

/** First `/` level of a name: `@SR-PrEP` for `@SR-PrEP/_exclu`. */
export function topLevel(name: string): string {
  const cut = name.indexOf("/");
  return cut > 0 ? name.slice(0, cut) : name;
}

/** A Project is the top level of a name starting with `@` (GLOSSARY). */
export function projectOf(name: string): string | null {
  return name.startsWith("@") ? topLevel(name) : null;
}

export function inTop(name: string, top: string): boolean {
  return name === top || name.startsWith(top + "/");
}

export function levels(name: string): number {
  return name.split("/").length;
}

export interface RenamePlan {
  pairs: [string, string][];
  preview: ChangePreview;
  /** Levels of the deepest new name. */
  levels: number;
}

export class BrowserModel {
  scope: Scope = { kind: "all" };
  chip: Chip = "all";
  text = "";
  sort: Sort = { key: "name", dir: 1 };
  collapsed = new Set<string>();
  /** Selected tag names. Kept by name so it survives a refresh. */
  selected = new Set<string>();
  /** Number of other tags in a tag's Similar Tags group, once known. */
  similarCounts = new Map<string, number>();

  private cachedRows: TagRow[] | null = null;

  constructor(private svc: TagDeclutterService) {}

  /** Call when the backend data changed or the state was set directly. */
  invalidate(): void {
    this.cachedRows = null;
    // forget tags that no longer exist
    for (const name of this.selected)
      if (!this.svc.getTag(name)) this.selected.delete(name);
  }

  setScope(scope: Scope): void {
    this.scope = scope;
    this.cachedRows = null;
  }
  setChip(chip: Chip): void {
    this.chip = chip;
    this.cachedRows = null;
  }
  setText(text: string): void {
    this.text = text;
    this.cachedRows = null;
  }
  setSort(sort: Sort): void {
    this.sort = sort;
    this.cachedRows = null;
  }
  toggleCollapsed(name: string): void {
    if (!this.collapsed.delete(name)) this.collapsed.add(name);
    this.cachedRows = null;
  }
  setSimilarCounts(counts: Map<string, number>): void {
    this.similarCounts = counts;
    if (this.sort.key === "similar") this.cachedRows = null;
  }

  // -------------------------------------------------------------------------
  // Left pane
  // -------------------------------------------------------------------------

  categories(): TagCategory[] {
    return this.svc.getCategories();
  }

  sidebar(): { categories: SidebarEntry[]; sections: SidebarSection[] } {
    const stats = this.svc.getStats();
    const cats = this.categories();
    const categories: SidebarEntry[] = [
      { scope: { kind: "all" }, label: "All tags", count: stats.tags },
      ...cats.map((c): SidebarEntry => ({
        scope: { kind: "category", id: c.id },
        label: c.name,
        count: stats.byCategory[c.id] ?? 0,
        color: c.color,
        prefix: c.prefix,
        protected: c.protected,
        category: c,
      })),
      {
        scope: { kind: "none" },
        label: "No category",
        count: stats.uncategorised,
      },
    ];
    const sections = cats
      .filter((c) => c.showTopLevel)
      .map((c) => {
        const counts = new Map<string, number>();
        for (const v of this.svc.getTags({ categoryId: c.id })) {
          const top = topLevel(v.name);
          counts.set(top, (counts.get(top) ?? 0) + 1);
        }
        return {
          category: c,
          entries: [...counts]
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([top, count]): SidebarEntry => ({
              scope: { kind: "top", categoryId: c.id, top },
              label: top,
              count,
            })),
        };
      });
    return { categories, sections };
  }

  scopeLabel(scope: Scope = this.scope): string {
    switch (scope.kind) {
      case "all":
        return "All";
      case "none":
        return "No category";
      case "category":
        return this.categories().find((c) => c.id === scope.id)?.name ?? "?";
      case "top":
        return scope.top;
    }
  }

  /** The selected category, for the right pane and Edit category… */
  scopeCategory(): TagCategory | undefined {
    const s = this.scope;
    const id =
      s.kind === "category" ? s.id : s.kind === "top" ? s.categoryId : null;
    return id ? this.categories().find((c) => c.id === id) : undefined;
  }

  // -------------------------------------------------------------------------
  // Toolbar chips and rows
  // -------------------------------------------------------------------------

  /** Tags of the current scope, before chips and search. */
  private scopeViews(): TagView[] {
    const s = this.scope;
    switch (s.kind) {
      case "all":
        return this.svc.getTags();
      case "none":
        return this.svc.getTags({ categoryId: null });
      case "category":
        return this.svc.getTags({ categoryId: s.id });
      case "top":
        return this.svc
          .getTags({ categoryId: s.categoryId })
          .filter((v) => inTop(v.name, s.top));
    }
  }

  private importedIds(): Set<string> {
    return new Set(
      this.categories()
        .filter((c) => c.builtin === "imported")
        .map((c) => c.id),
    );
  }

  /** "Likely Imported" chip: the warning fires and the tag is not in Imported. */
  isLikelyImported(v: TagView, imported = this.importedIds()): boolean {
    return (
      v.likelyImportedReasons.length > 0 &&
      !v.categoryIds.some((id) => imported.has(id))
    );
  }

  chipCounts(): Record<Chip, number> {
    const imported = this.importedIds();
    const views = this.scopeViews();
    let unused = 0;
    let likely = 0;
    for (const v of views) {
      if (v.itemCount === 0) unused++;
      if (this.isLikelyImported(v, imported)) likely++;
    }
    return { all: views.length, unused, likelyImported: likely };
  }

  /** Tags shown in the table, in order: scope, chip, search, sort. */
  rows(): TagRow[] {
    if (this.cachedRows) return this.cachedRows;
    const imported = this.importedIds();
    const text = searchKey(this.text.trim());
    const views = this.scopeViews().filter(
      (v) =>
        (this.chip !== "unused" || v.itemCount === 0) &&
        (this.chip !== "likelyImported" ||
          this.isLikelyImported(v, imported)) &&
        (!text || searchKey(v.name).includes(text)),
    );
    const order = new Map(this.categories().map((c, i) => [c.id, i]));
    this.cachedRows = buildRows(views, {
      sort: this.sort,
      collapsed: this.collapsed,
      categoryOrder: (id) => order.get(id) ?? Infinity,
      projectOf: (v) => projectOf(v.name) ?? "",
      similarCount: (n) => this.similarCounts.get(n) ?? 0,
    });
    return this.cachedRows;
  }

  /** Status bar text: how many rows of the scope match. */
  statusText(): string {
    const shown = this.rows().length;
    const total = this.chipCounts().all;
    const parts: string[] = [];
    if (this.text.trim()) {
      parts.push(
        `${fmt(shown)} of ${fmt(total)} tags match “${this.text.trim()}”`,
      );
    } else if (this.scope.kind === "all" && this.chip === "all") {
      parts.push(`${fmt(shown)} tags`);
    } else {
      parts.push(
        `Showing ${fmt(shown)} of ${fmt(total)} ${this.scope.kind === "all" ? "" : this.scopeLabel() + " "}tags`,
      );
    }
    if (this.selected.size) parts.push(`${fmt(this.selected.size)} selected`);
    return parts.join(" · ");
  }

  // -------------------------------------------------------------------------
  // Selection
  // -------------------------------------------------------------------------

  setSelection(names: Iterable<string>): void {
    this.selected = new Set(names);
  }

  /** Every row that matches, from the data (ADR 0006). */
  selectAll(): void {
    this.selected = new Set(this.rows().map((r) => r.name));
  }

  selectedViews(): TagView[] {
    return [...this.selected]
      .map((n) => this.svc.getTag(n))
      .filter((v): v is TagView => !!v);
  }

  /** Distinct items carrying at least one selected tag. */
  selectedItemCount(): number {
    return this.svc.previewDelete([...this.selected]).itemCount;
  }

  // -------------------------------------------------------------------------
  // Renames planned from the right pane
  // -------------------------------------------------------------------------

  /**
   * Giving tags a parent renames them (ADR 0005): `adherence` with parent
   * `HIV/PrEP` → `HIV/PrEP/adherence`. An empty parent keeps the last level.
   */
  planParent(tags: string[], parent: string): RenamePlan {
    const p = parent.trim().replace(/\/+$/, "");
    const pairs = tags.map((t): [string, string] => {
      const leaf = t.slice(t.lastIndexOf("/") + 1);
      return [t, p ? `${p}/${leaf}` : leaf];
    });
    return this.plan(pairs, p, tags);
  }

  /**
   * Moving tags into a Project renames them under its top level
   * (`@SR-PrEP/…`); `null` takes them out of any Project.
   */
  planProject(tags: string[], project: string | null): RenamePlan {
    const pairs = tags.map((t): [string, string] => {
      const current = projectOf(t);
      const rest = current ? t.slice(current.length + 1) || t : t;
      return [t, project ? `${project}/${rest}` : rest];
    });
    return this.plan(pairs, null, tags);
  }

  private plan(
    pairs: [string, string][],
    parent: string | null,
    tags: string[],
  ): RenamePlan {
    const changed = pairs.filter(([o, n]) => o !== n);
    const blocked: ChangePreview["blocked"] = [];
    if (parent !== null) {
      for (const t of tags) {
        if (parent === t || parent.startsWith(t + "/"))
          blocked.push({
            tag: t,
            reason: `“${parent}” is below “${t}”: that would make a loop`,
          });
      }
    }
    const preview = changed.length
      ? this.svc.previewRenameMany(changed)
      : { itemCount: 0, blocked: [], warnings: [] };
    return {
      pairs: changed,
      preview: { ...preview, blocked: [...blocked, ...preview.blocked] },
      levels: Math.max(0, ...pairs.map(([, n]) => levels(n))),
    };
  }

  /** Projects in use: every distinct `@` top level. */
  projects(): string[] {
    const set = new Set<string>();
    for (const v of this.svc.getTags()) {
      const p = projectOf(v.name);
      if (p) set.add(p);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }
}

export const MAX_TAG_LEVELS = MAX_LEVELS;

/** Search ignores case and accents: "adher" finds "adhérence". */
export function searchKey(s: string): string {
  return stripDiacritics(s).toLowerCase();
}

export function fmt(n: number): string {
  return n.toLocaleString("en-US");
}
