/**
 * Domain types for Tag Declutter. Terms follow GLOSSARY.md.
 *
 * Everything in this folder is pure TypeScript: no Zotero globals, so it can
 * be unit-tested in Node.
 */

/** Zotero's own flag: 0 = manual, 1 = automatic. Not a Tag Category. */
export type ZoteroTagType = 0 | 1;

/** One tag on one item, as read from Zotero. */
export interface TagAssignment {
  itemID: number;
  itemKey: string;
  tag: string;
  type: ZoteroTagType;
  /** Item is in the trash. Counted in History diffs, not in item counts. */
  inTrash: boolean;
}

// ---------------------------------------------------------------------------
// Plugin data (stored in the Zotero data folder, not synced: ADR 0002)
// ---------------------------------------------------------------------------

/** Default categories have a stable `builtin` key so code can find them. */
export type BuiltinCategory = "imported" | "workflow";

export interface TagCategory {
  id: string;
  name: string;
  /** CSS colour, for the UI. */
  color?: string;
  /**
   * Category Prefix (e.g. `#`, `_`). Used by "apply prefix" and, when the
   * category is created with one, by an automatic prefix Category Rule.
   */
  prefix?: string;
  /** Protected Category: tags may be renamed, never merged or deleted. */
  protected: boolean;
  builtin?: BuiltinCategory;
  description?: string;
  /**
   * "Show top level in sidebar" (ADR 0004): list each distinct first level
   * of the category's tag names (`@SR-PrEP`) under it in the left pane.
   */
  showTopLevel?: boolean;
}

export type CategoryRuleKind =
  /** tag starts with pattern */
  | "prefix"
  /** tag ends with pattern */
  | "suffix"
  /** tag contains pattern */
  | "contains"
  /** tag equals pattern */
  | "exact"
  /** JavaScript regular expression (unicode flag always on) */
  | "regex"
  /** Zotero's automatic flag is set on at least one item (pattern unused) */
  | "zoteroAutomatic"
  /** the "likely Imported" heuristic fires (pattern unused) */
  | "likelyImported";

/** Assigns matching tags to a category. Rules are tried in list order. */
export interface CategoryRule {
  id: string;
  categoryId: string;
  kind: CategoryRuleKind;
  pattern: string;
  caseSensitive: boolean;
  enabled: boolean;
}

export interface Project {
  id: string;
  name: string;
  /** Key of the linked Zotero collection, if any. */
  collectionKey?: string;
  /** Optional name prefix, e.g. `@PrEP/`, read as a rule for the Project. */
  prefix?: string;
  color?: string;
  description?: string;
}

/** What the user has set by hand on one tag. Absent fields mean "not set". */
export interface TagMeta {
  /** Manual Tag Categories; `[]` = manually "no category". Beats rules. */
  categoryIds?: string[];
  /** Manual Project; `null` = manually "whole Library" (beats prefix). */
  projectId?: string | null;
  note?: string;
}

export interface PluginSettings {
  /** Words that make a tag look like an imported subject heading. */
  connectingWords: string[];
  /** Words kept lower case in Title Case (unless first). */
  titleCaseSmallWords: string[];
}

export interface PluginData {
  schemaVersion: 1;
  categories: TagCategory[];
  rules: CategoryRule[];
  projects: Project[];
  /** Keyed by exact tag name. */
  tagMeta: Record<string, TagMeta>;
  /** Preferred Label -> former names. */
  synonyms: Record<string, string[]>;
  /** Pairs the user said are not Similar Tags; key from `pairKey()`. */
  dismissedPairs: string[];
  settings: PluginSettings;
}

// ---------------------------------------------------------------------------
// Views returned to the UI
// ---------------------------------------------------------------------------

export type AssignmentSource = "manual" | "rule";

export interface TagView {
  name: string;
  /** Items carrying the tag, trash excluded. */
  itemCount: number;
  /** Zotero flags seen on this tag across items. */
  zoteroTypes: ZoteroTagType[];
  /** Every Tag Category the tag is in; empty = none. */
  categoryIds: string[];
  categorySource: AssignmentSource | null;
  /** Rules that matched, when `categorySource === "rule"`. */
  categoryRuleIds?: string[];
  projectId: string | null;
  projectSource: "manual" | "prefix" | null;
  parent: string | null;
  /** The Parent Tag is only ever the `/` path in the name (ADR 0005). */
  parentSource: "path" | null;
  protected: boolean;
  /** "likely Imported" warning: why the tag looks like a subject heading. */
  likelyImportedReasons: string[];
  /** Set when this name is a recorded Synonym of a Preferred Label. */
  synonymOf?: string;
  note?: string;
}

export interface TagQuery {
  /** Case-insensitive substring of the name. */
  text?: string;
  /** Category id; `null` = uncategorised. */
  categoryId?: string | null;
  /** Project id; `null` = whole Library (no project). */
  projectId?: string | null;
  likelyImported?: boolean;
  minItems?: number;
  sort?: "name" | "count";
}

export interface HierarchyNode {
  name: string;
  /** False for a path segment that is not itself a tag (`#HIV` in `#HIV/PrEP`). */
  exists: boolean;
  itemCount: number;
  children: HierarchyNode[];
}
