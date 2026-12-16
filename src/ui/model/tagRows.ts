/**
 * Rows of the tag table, built from the backend's tag views. Pure: no DOM,
 * no Zotero. The table is virtualised (ADR 0006): it draws a few of these
 * rows, but filters, sorting and counts run here, on all of them.
 */
import type { TagView } from "../../backend/model/types";

export type SortKey = "name" | "count" | "category" | "project" | "similar";

export interface Sort {
  key: SortKey;
  dir: 1 | -1;
}

export interface TagRow {
  name: string;
  view: TagView;
  /** Ancestors of this tag that are also rows (tree mode only). */
  depth: number;
  /**
   * Grey part shown before `label`: the parent path when the parent is not a
   * row above (`HIV/PrEP/` before `adherence`), empty for an indented child.
   */
  pathPrefix: string;
  /** The rest of the name: the leaf, or the path below the row's ancestor. */
  label: string;
  /** A later row is below this tag (tree mode only). */
  hasChildren: boolean;
  collapsed: boolean;
}

const collator = new Intl.Collator(undefined, {
  sensitivity: "base",
  numeric: true,
});

/** Compare names segment by segment, so `a/b` follows `a` and precedes `a b`. */
export function compareTagPaths(a: string, b: string): number {
  const sa = a.split("/");
  const sb = b.split("/");
  const n = Math.min(sa.length, sb.length);
  for (let i = 0; i < n; i++) {
    const c = collator.compare(sa[i], sb[i]);
    if (c) return c;
  }
  if (sa.length !== sb.length) return sa.length - sb.length;
  // same ignoring case and accents: keep a stable order
  return a < b ? -1 : a > b ? 1 : 0;
}

function splitLast(name: string): [string, string] {
  const cut = name.lastIndexOf("/");
  return cut > 0 ? [name.slice(0, cut + 1), name.slice(cut + 1)] : ["", name];
}

export interface RowOptions {
  sort: Sort;
  collapsed?: ReadonlySet<string>;
  /** For sorting by Category: the category order. */
  categoryOrder?: (id: string) => number;
  /** For sorting by Project. */
  projectOf?: (v: TagView) => string;
  /** For sorting by Similar tags. */
  similarCount?: (name: string) => number;
}

/**
 * Sorted rows. Sorting by name ascending gives a tree: each tag follows its
 * nearest `/` ancestor in the list and is indented under it. Every other
 * sort is flat.
 */
export function buildRows(views: TagView[], opts: RowOptions): TagRow[] {
  const { sort } = opts;
  if (sort.key === "name" && sort.dir === 1) return treeRows(views, opts);

  const byName = (a: TagView, b: TagView) => compareTagPaths(a.name, b.name);
  let cmp: (a: TagView, b: TagView) => number;
  switch (sort.key) {
    case "count":
      cmp = (a, b) => a.itemCount - b.itemCount || byName(a, b);
      break;
    case "category": {
      const order = opts.categoryOrder ?? (() => 0);
      const first = (v: TagView) =>
        v.categoryIds.length ? order(v.categoryIds[0]) : Infinity;
      cmp = (a, b) => first(a) - first(b) || byName(a, b);
      break;
    }
    case "project": {
      const p = opts.projectOf ?? (() => "");
      cmp = (a, b) => {
        const pa = p(a);
        const pb = p(b);
        if (!pa !== !pb) return pa ? -1 : 1; // tags with a Project first
        return collator.compare(pa, pb) || byName(a, b);
      };
      break;
    }
    case "similar": {
      const s = opts.similarCount ?? (() => 0);
      cmp = (a, b) => s(a.name) - s(b.name) || byName(a, b);
      break;
    }
    default:
      cmp = byName;
  }
  const sorted = [...views].sort((a, b) => cmp(a, b) * sort.dir);
  return sorted.map((view) => {
    const [pathPrefix, label] = splitLast(view.name);
    return {
      name: view.name,
      view,
      depth: 0,
      pathPrefix,
      label,
      hasChildren: false,
      collapsed: false,
    };
  });
}

function treeRows(views: TagView[], opts: RowOptions): TagRow[] {
  const collapsed = opts.collapsed ?? new Set<string>();
  const sorted = [...views].sort((a, b) => compareTagPaths(a.name, b.name));
  const out: TagRow[] = [];
  const stack: TagRow[] = [];
  // depth of the shallowest collapsed ancestor still open on the stack
  let hiddenBelow = Infinity;
  for (let i = 0; i < sorted.length; i++) {
    const view = sorted[i];
    const name = view.name;
    while (stack.length && !name.startsWith(stack[stack.length - 1].name + "/"))
      stack.pop();
    if (stack.length < hiddenBelow) hiddenBelow = Infinity;
    const parent = stack[stack.length - 1];
    const next = sorted[i + 1]?.name;
    const row: TagRow = parent
      ? {
          name,
          view,
          depth: stack.length,
          pathPrefix: "",
          label: name.slice(parent.name.length + 1),
          hasChildren: false,
          collapsed: false,
        }
      : (() => {
          const [pathPrefix, label] = splitLast(name);
          return {
            name,
            view,
            depth: 0,
            pathPrefix,
            label,
            hasChildren: false,
            collapsed: false,
          };
        })();
    row.hasChildren = !!next && next.startsWith(name + "/");
    row.collapsed = row.hasChildren && collapsed.has(name);
    if (hiddenBelow === Infinity) out.push(row);
    stack.push(row);
    if (row.collapsed && hiddenBelow === Infinity) hiddenBelow = stack.length;
  }
  return out;
}
