import type {
  AssignmentSource,
  CategoryRule,
  HierarchyNode,
  PluginData,
  TagView,
  ZoteroTagType,
} from "../model/types";
import type { LibraryIndex } from "./libraryIndex";
import { escapeRegExp, tokens } from "./text";

// ---------------------------------------------------------------------------
// "likely Imported" heuristic
// ---------------------------------------------------------------------------

/**
 * Reasons a tag looks like an imported subject heading rather than one the
 * user chose. Empty array = no warning. Never decides a category on its own
 * (unless the user enables the `likelyImported` rule).
 */
export function likelyImportedReasons(
  tag: string,
  connectingWords: string[],
): string[] {
  if (/^[#@_]/.test(tag)) return []; // prefixed: chosen by the user
  const reasons: string[] = [];
  const words = new Set(connectingWords.map((w) => w.toLowerCase()));
  const toks = tokens(tag);
  const found = toks.filter((t, i) => i > 0 && words.has(t));
  if (found.length)
    reasons.push(`connecting word: ${[...new Set(found)].join(", ")}`);
  // MeSH inverted form: "Infections, HIV" / "Neoplasms, Breast"
  if (/^[^,]+, [^,]+$/u.test(tag) && toks.length <= 6)
    reasons.push('inverted heading ("X, Y")');
  // MeSH qualifier: "HIV Infections/drug therapy"
  if (/^[^/]+\/\p{Ll}[\p{Ll} ,-]*$/u.test(tag))
    reasons.push('subheading after "/"');
  // long multi-word headings are rarely typed by hand
  if (toks.length >= 5) reasons.push(`${toks.length} words`);
  return reasons;
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

export interface RuleContext {
  zoteroTypes: Set<ZoteroTagType> | ZoteroTagType[];
  likelyImported: boolean;
}

const regexCache = new Map<string, RegExp | null>();

/** Compile a rule to a RegExp, or null if the pattern is invalid. */
export function ruleRegex(
  rule: Pick<CategoryRule, "kind" | "pattern" | "caseSensitive">,
): RegExp | null {
  const flags = rule.caseSensitive ? "u" : "iu";
  let src: string;
  switch (rule.kind) {
    case "prefix":
      src = `^${escapeRegExp(rule.pattern)}`;
      break;
    case "suffix":
      src = `${escapeRegExp(rule.pattern)}$`;
      break;
    case "contains":
      src = escapeRegExp(rule.pattern);
      break;
    case "exact":
      src = `^${escapeRegExp(rule.pattern)}$`;
      break;
    case "regex":
      src = rule.pattern;
      break;
    default:
      return null;
  }
  const key = `${flags}/${src}`;
  if (!regexCache.has(key)) {
    try {
      regexCache.set(key, new RegExp(src, flags));
    } catch {
      regexCache.set(key, null);
    }
  }
  return regexCache.get(key)!;
}

/** Throws with a readable message if the rule cannot be used. */
export function validateRule(
  rule: Pick<CategoryRule, "kind" | "pattern" | "caseSensitive">,
): void {
  if (rule.kind === "zoteroAutomatic" || rule.kind === "likelyImported") return;
  if (!rule.pattern) throw new Error("The rule needs a pattern");
  if (rule.kind === "regex") {
    try {
      new RegExp(rule.pattern, rule.caseSensitive ? "u" : "iu");
    } catch (e) {
      throw new Error(`Invalid regular expression: ${(e as Error).message}`, {
        cause: e,
      });
    }
  }
}

export function ruleMatches(
  rule: CategoryRule,
  tag: string,
  ctx: RuleContext,
): boolean {
  if (!rule.enabled) return false;
  if (rule.kind === "zoteroAutomatic") {
    return [...ctx.zoteroTypes].includes(1);
  }
  if (rule.kind === "likelyImported") return ctx.likelyImported;
  const re = ruleRegex(rule);
  return re ? re.test(tag) : false;
}

// ---------------------------------------------------------------------------
// Resolution: manual > rule
// ---------------------------------------------------------------------------

export interface ResolvedCategory {
  /** Every category the tag is in, in the order of the category list. */
  categoryIds: string[];
  source: AssignmentSource | null;
  /** Rules that matched, when `source === "rule"`. */
  ruleIds?: string[];
}

/** A tag is in every category whose rules match it; a manual list wins. */
export function resolveCategory(
  data: PluginData,
  tag: string,
  ctx: RuleContext,
): ResolvedCategory {
  const meta = data.tagMeta[tag];
  if (meta && meta.categoryIds !== undefined) {
    const manual = new Set(meta.categoryIds);
    return {
      categoryIds: data.categories
        .map((c) => c.id)
        .filter((id) => manual.has(id)),
      source: "manual",
    };
  }
  const matched = data.rules.filter((r) => ruleMatches(r, tag, ctx));
  if (!matched.length) return { categoryIds: [], source: null };
  const ids = new Set(matched.map((r) => r.categoryId));
  return {
    categoryIds: data.categories.map((c) => c.id).filter((id) => ids.has(id)),
    source: "rule",
    ruleIds: matched.map((r) => r.id),
  };
}

export function resolveProject(
  data: PluginData,
  tag: string,
): { projectId: string | null; source: "manual" | "prefix" | null } {
  const meta = data.tagMeta[tag];
  if (meta && meta.projectId !== undefined)
    return { projectId: meta.projectId, source: "manual" };
  let best: { id: string; len: number } | null = null;
  for (const p of data.projects) {
    if (
      p.prefix &&
      tag.startsWith(p.prefix) &&
      (!best || p.prefix.length > best.len)
    ) {
      best = { id: p.id, len: p.prefix.length };
    }
  }
  return best
    ? { projectId: best.id, source: "prefix" }
    : { projectId: null, source: null };
}

/** All prefixes the user has declared (categories and projects). */
export function knownPrefixes(data: PluginData): string[] {
  return [
    ...data.categories.map((c) => c.prefix),
    ...data.projects.map((p) => p.prefix),
  ].filter((p): p is string => !!p);
}

/**
 * Parent Tag: manual value wins; otherwise the part before the last `/`, in
 * every name (`Methods/RCT` -> `Methods`, `@SR-PrEP/Outcomes` -> `@SR-PrEP`).
 * ADR 0002.
 */
export function resolveParent(
  data: PluginData,
  tag: string,
): { parent: string | null; source: "manual" | "path" | null } {
  const meta = data.tagMeta[tag];
  if (meta && meta.parent !== undefined)
    return { parent: meta.parent, source: "manual" };
  const parent = pathParent(tag);
  return parent ? { parent, source: "path" } : { parent: null, source: null };
}

/** A tag name has at most this many `/` levels (ADR 0005). */
export const MAX_LEVELS = 3;

/** Why `name` is too deep, or null if it is not. */
export function tooDeep(name: string): string | null {
  const levels = name.split("/").length;
  return levels > MAX_LEVELS
    ? `${levels} levels: a name has at most three levels`
    : null;
}

/**
 * Add the `/` descendants of every renamed tag: renaming `HIV` to
 * `HIV Infection` also renames `HIV/PrEP` to `HIV Infection/PrEP`. A
 * descendant follows its nearest renamed ancestor; an explicit pair wins.
 */
export function withDescendants(
  pairs: [string, string][],
  names: Iterable<string>,
): [string, string][] {
  const target = new Map(pairs);
  const out = [...pairs];
  for (const name of names) {
    if (target.has(name)) continue;
    let anc: string | null = name;
    while ((anc = pathParent(anc)) && !target.has(anc));
    if (anc) out.push([name, target.get(anc)! + name.slice(anc.length)]);
  }
  return out;
}

/** The path before the last `/`, or null if there is none. */
export function pathParent(name: string): string | null {
  const cut = name.lastIndexOf("/");
  if (cut <= 0) return null;
  const parent = name.slice(0, cut);
  return /^[#@_]*$/.test(parent) ? null : parent;
}

/** Is this name a recorded Synonym? Returns its Preferred Label. */
export function synonymIndex(data: PluginData): Map<string, string> {
  const m = new Map<string, string>();
  for (const [label, names] of Object.entries(data.synonyms)) {
    for (const n of names) m.set(n, label);
  }
  return m;
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

export function buildTagViews(
  data: PluginData,
  index: LibraryIndex,
): Map<string, TagView> {
  const protectedCats = new Set(
    data.categories.filter((c) => c.protected).map((c) => c.id),
  );
  const syn = synonymIndex(data);
  const out = new Map<string, TagView>();
  for (const t of index.tags.values()) {
    const reasons = likelyImportedReasons(
      t.name,
      data.settings.connectingWords,
    );
    const cat = resolveCategory(data, t.name, {
      zoteroTypes: t.zoteroTypes,
      likelyImported: reasons.length > 0,
    });
    const proj = resolveProject(data, t.name);
    const par = resolveParent(data, t.name);
    out.set(t.name, {
      name: t.name,
      itemCount: t.items.size,
      zoteroTypes: [...t.zoteroTypes].sort(),
      categoryIds: cat.categoryIds,
      categorySource: cat.source,
      categoryRuleIds: cat.ruleIds,
      projectId: proj.projectId,
      projectSource: proj.source,
      parent: par.parent,
      parentSource: par.source,
      protected: cat.categoryIds.some((id) => protectedCats.has(id)),
      likelyImportedReasons: reasons,
      synonymOf: syn.get(t.name),
      note: data.tagMeta[t.name]?.note,
    });
  }
  return out;
}

/** Tree of Parent Tags. Segments that are not tags appear with exists=false. */
export function buildHierarchy(
  views: Map<string, TagView>,
  opts: { onlyWithChildren?: boolean } = {},
): HierarchyNode[] {
  const nodes = new Map<string, HierarchyNode>();
  const parentOf = new Map<string, string | null>();
  const node = (name: string): HierarchyNode => {
    let n = nodes.get(name);
    if (!n) {
      const v = views.get(name);
      n = { name, exists: !!v, itemCount: v?.itemCount ?? 0, children: [] };
      nodes.set(name, n);
    }
    return n;
  };
  for (const v of views.values()) {
    node(v.name);
    parentOf.set(v.name, v.parent);
    // implied ancestors of a path: `#A/B/C` -> `#A/B` -> `#A`
    let parent = v.parent;
    while (
      parent &&
      v.parentSource === "path" &&
      !views.has(parent) &&
      !parentOf.has(parent)
    ) {
      node(parent);
      const grand = pathParent(parent);
      parentOf.set(parent, grand);
      parent = grand;
    }
  }
  // attach, refusing cycles
  const roots: HierarchyNode[] = [];
  for (const [name, n] of nodes) {
    const p = parentOf.get(name) ?? null;
    let cyclic = false;
    for (let a = p, guard = 0; a; a = parentOf.get(a) ?? null, guard++) {
      if (a === name || guard > 1000) {
        cyclic = true;
        break;
      }
    }
    if (p && !cyclic) node(p).children.push(n);
    else roots.push(n);
  }
  const sortRec = (list: HierarchyNode[]) => {
    list.sort((a, b) => a.name.localeCompare(b.name));
    list.forEach((c) => sortRec(c.children));
  };
  sortRec(roots);
  return opts.onlyWithChildren
    ? roots.filter((r) => r.children.length > 0)
    : roots;
}
