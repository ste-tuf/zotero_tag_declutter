import { DEFAULT_CONNECTING_WORDS, DEFAULT_SMALL_WORDS } from "../logic/text";
import type {
  CategoryRule,
  CategoryRuleKind,
  PluginData,
  Project,
  TagCategory,
  TagMeta,
} from "./types";

export function newId(prefix = "id"): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  const rand = c?.randomUUID
    ? c.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export const IMPORTED_CATEGORY_ID = "cat-imported";
export const WORKFLOW_CATEGORY_ID = "cat-workflow";

/**
 * Default data: the two default categories of the glossary, each recognised
 * by editable rules. The user can rename, edit or delete all of it.
 */
export function defaultPluginData(): PluginData {
  const categories: TagCategory[] = [
    {
      id: IMPORTED_CATEGORY_ID,
      name: "Imported",
      builtin: "imported",
      protected: false,
      color: "#8e8e93",
      description:
        "Subject headings that arrived with a record (MeSH, Emtree, author keywords).",
    },
    {
      id: WORKFLOW_CATEGORY_ID,
      name: "Workflow",
      builtin: "workflow",
      protected: true,
      color: "#ff9500",
      description: "Screening and appraisal decisions on items.",
    },
  ];
  const rule = (
    id: string,
    categoryId: string,
    kind: CategoryRuleKind,
    pattern = "",
    enabled = true,
  ): CategoryRule => ({
    id,
    categoryId,
    kind,
    pattern,
    caseSensitive: false,
    enabled,
  });
  const rules: CategoryRule[] = [
    // Workflow first: a screening marker must never fall into Imported.
    rule(
      "rule-workflow-exclu",
      WORKFLOW_CATEGORY_ID,
      "regex",
      "^(exclu|inclu|exclude|include)[_ -]",
    ),
    rule(
      "rule-workflow-niveau",
      WORKFLOW_CATEGORY_ID,
      "prefix",
      "Niveau de preuve",
    ),
    rule(
      "rule-workflow-symbol",
      WORKFLOW_CATEGORY_ID,
      "regex",
      "^[\\p{Extended_Pictographic}\\p{So}\\u2B55\\u274C\\u2705\\uFE0F\\s]+$",
    ),
    rule("rule-imported-automatic", IMPORTED_CATEGORY_ID, "zoteroAutomatic"),
    // MeSH qualifier: "HIV Infections/drug therapy" (lower-case after /)
    rule(
      "rule-imported-mesh-qualifier",
      IMPORTED_CATEGORY_ID,
      "regex",
      "^[^#@_/][^/]*/\\p{Ll}[\\p{Ll} ,-]*$",
      true,
    ),
    // MeSH star (major topic) as exported by some databases: "*HIV Infections"
    rule("rule-imported-mesh-star", IMPORTED_CATEGORY_ID, "prefix", "*"),
    // Off by default: turns the "likely Imported" warning into a rule.
    rule(
      "rule-imported-heuristic",
      IMPORTED_CATEGORY_ID,
      "likelyImported",
      "",
      false,
    ),
  ];
  // The qualifier regex is case-sensitive on purpose.
  rules.find((r) => r.id === "rule-imported-mesh-qualifier")!.caseSensitive =
    true;
  return {
    schemaVersion: 1,
    categories,
    rules,
    projects: [],
    tagMeta: {},
    synonyms: {},
    dismissedPairs: [],
    settings: {
      connectingWords: [...DEFAULT_CONNECTING_WORDS],
      titleCaseSmallWords: [...DEFAULT_SMALL_WORDS],
    },
  };
}

export class PluginDataError extends Error {}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function str(v: unknown, field: string): string {
  if (typeof v !== "string")
    throw new PluginDataError(`${field} must be a string`);
  return v;
}
function optStr(v: unknown, field: string): string | undefined {
  return v === undefined || v === null ? undefined : str(v, field);
}

const RULE_KINDS: CategoryRuleKind[] = [
  "prefix",
  "suffix",
  "contains",
  "exact",
  "regex",
  "zoteroAutomatic",
  "likelyImported",
];

/**
 * Validate and normalise data read from disk or from an import file.
 * Throws PluginDataError with a readable message.
 */
export function parsePluginData(json: unknown): PluginData {
  if (!isObj(json))
    throw new PluginDataError("Plugin data must be a JSON object");
  if (json.schemaVersion !== 1) {
    throw new PluginDataError(
      `Unsupported schemaVersion: ${String(json.schemaVersion)}`,
    );
  }
  const base = defaultPluginData();
  const categories: TagCategory[] = (
    Array.isArray(json.categories) ? json.categories : []
  ).map((c: unknown, i: number) => {
    if (!isObj(c))
      throw new PluginDataError(`categories[${i}] must be an object`);
    return {
      id: str(c.id, `categories[${i}].id`),
      name: str(c.name, `categories[${i}].name`),
      color: optStr(c.color, `categories[${i}].color`),
      prefix: optStr(c.prefix, `categories[${i}].prefix`),
      protected: Boolean(c.protected),
      builtin:
        c.builtin === "imported" || c.builtin === "workflow"
          ? c.builtin
          : undefined,
      description: optStr(c.description, `categories[${i}].description`),
      showTopLevel: c.showTopLevel === true ? true : undefined,
    };
  });
  const catIds = new Set(categories.map((c) => c.id));
  if (catIds.size !== categories.length)
    throw new PluginDataError("Duplicate category id");

  const rules: CategoryRule[] = (
    Array.isArray(json.rules) ? json.rules : []
  ).map((r: unknown, i: number) => {
    if (!isObj(r)) throw new PluginDataError(`rules[${i}] must be an object`);
    const kind = r.kind as CategoryRuleKind;
    if (!RULE_KINDS.includes(kind))
      throw new PluginDataError(`rules[${i}].kind is invalid`);
    const categoryId = str(r.categoryId, `rules[${i}].categoryId`);
    if (!catIds.has(categoryId)) {
      throw new PluginDataError(
        `rules[${i}] points to unknown category ${categoryId}`,
      );
    }
    return {
      id: str(r.id, `rules[${i}].id`),
      categoryId,
      kind,
      pattern: typeof r.pattern === "string" ? r.pattern : "",
      caseSensitive: Boolean(r.caseSensitive),
      enabled: r.enabled !== false,
    };
  });

  const projects: Project[] = (
    Array.isArray(json.projects) ? json.projects : []
  ).map((p: unknown, i: number) => {
    if (!isObj(p))
      throw new PluginDataError(`projects[${i}] must be an object`);
    return {
      id: str(p.id, `projects[${i}].id`),
      name: str(p.name, `projects[${i}].name`),
      collectionKey: optStr(p.collectionKey, `projects[${i}].collectionKey`),
      prefix: optStr(p.prefix, `projects[${i}].prefix`),
      color: optStr(p.color, `projects[${i}].color`),
      description: optStr(p.description, `projects[${i}].description`),
    };
  });
  const projIds = new Set(projects.map((p) => p.id));

  const tagMeta: Record<string, TagMeta> = {};
  if (isObj(json.tagMeta)) {
    for (const [tag, m] of Object.entries(json.tagMeta)) {
      if (!isObj(m)) continue;
      const meta: TagMeta = {};
      // schema 1 first stored one manual category as `categoryId`
      const manual: unknown = "categoryIds" in m ? m.categoryIds : m.categoryId;
      if (manual === null) meta.categoryIds = [];
      else if (typeof manual === "string" && catIds.has(manual))
        meta.categoryIds = [manual];
      else if (Array.isArray(manual))
        meta.categoryIds = manual.filter(
          (id): id is string => typeof id === "string" && catIds.has(id),
        );
      if (
        m.projectId === null ||
        (typeof m.projectId === "string" && projIds.has(m.projectId))
      ) {
        meta.projectId = m.projectId as string | null;
      }
      // `parent` from before ADR 0005 is dropped: only the name's path counts
      if (typeof m.note === "string") meta.note = m.note;
      if (Object.keys(meta).length) tagMeta[tag] = meta;
    }
  }

  const synonyms: Record<string, string[]> = {};
  if (isObj(json.synonyms)) {
    for (const [label, names] of Object.entries(json.synonyms)) {
      if (Array.isArray(names)) {
        const list = names.filter((n): n is string => typeof n === "string");
        if (list.length) synonyms[label] = [...new Set(list)];
      }
    }
  }

  const settings = isObj(json.settings) ? json.settings : {};
  const words = (v: unknown, fallback: string[]) =>
    Array.isArray(v)
      ? v.filter((w): w is string => typeof w === "string")
      : fallback;

  return {
    schemaVersion: 1,
    categories,
    rules,
    projects,
    tagMeta,
    synonyms,
    dismissedPairs: Array.isArray(json.dismissedPairs)
      ? json.dismissedPairs.filter((p): p is string => typeof p === "string")
      : [],
    settings: {
      connectingWords: words(
        settings.connectingWords,
        base.settings.connectingWords,
      ),
      titleCaseSmallWords: words(
        settings.titleCaseSmallWords,
        base.settings.titleCaseSmallWords,
      ),
    },
  };
}

/** Deep copy (plugin data is plain JSON). */
export function clonePluginData(d: PluginData): PluginData {
  return JSON.parse(JSON.stringify(d)) as PluginData;
}
