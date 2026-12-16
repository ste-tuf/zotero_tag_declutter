/**
 * Edit category… (screen B, ADR 0004): a draft of one category and its
 * Category Rules, kept until Save. Plugin data only: never changes tags.
 */
import {
  likelyImportedReasons,
  ruleMatches,
  validateRule,
} from "../../backend/logic/categorize";
import type {
  CategoryRule,
  CategoryRuleKind,
  TagCategory,
} from "../../backend/model/types";
import type { TagDeclutterService } from "../../backend/service";

export const RULE_KINDS: {
  kind: CategoryRuleKind;
  label: string;
  pattern: boolean;
}[] = [
  { kind: "prefix", label: "Starts with", pattern: true },
  { kind: "suffix", label: "Ends with", pattern: true },
  { kind: "contains", label: "Contains", pattern: true },
  { kind: "exact", label: "Is exactly", pattern: true },
  { kind: "regex", label: "Pattern", pattern: true },
  { kind: "zoteroAutomatic", label: "Zotero flag", pattern: false },
  { kind: "likelyImported", label: "Looks imported", pattern: false },
];

export function kindLabel(kind: CategoryRuleKind): string {
  return RULE_KINDS.find((k) => k.kind === kind)?.label ?? kind;
}

export function usesPattern(kind: CategoryRuleKind): boolean {
  return RULE_KINDS.find((k) => k.kind === kind)?.pattern ?? true;
}

/** The colours offered next to the hex field. */
export const SWATCHES = [
  "#3584e4",
  "#33d17a",
  "#f6d32d",
  "#ff7800",
  "#e01b24",
  "#9141ac",
  "#986a44",
  "#77767b",
];

export interface DraftRule {
  /** Draft-local key; equals the rule id for an existing rule. */
  key: string;
  /** Set for a rule that exists in the data. */
  id?: string;
  kind: CategoryRuleKind;
  pattern: string;
  caseSensitive: boolean;
  enabled: boolean;
}

type Fields = Pick<
  TagCategory,
  "name" | "prefix" | "color" | "protected" | "showTopLevel" | "description"
>;

let localKey = 0;

export class CategoryDraft {
  fields: Fields;
  rules: DraftRule[];
  readonly categoryId: string | null;
  private original: string;
  private matchCache = new Map<string, number | null>();

  /** `categoryId` null: a new category. */
  constructor(
    private svc: TagDeclutterService,
    categoryId: string | null,
  ) {
    this.categoryId = categoryId;
    const cat = categoryId
      ? svc.getCategories().find((c) => c.id === categoryId)
      : undefined;
    if (categoryId && !cat) throw new Error(`Unknown category ${categoryId}`);
    this.fields = cat
      ? {
          name: cat.name,
          prefix: cat.prefix ?? "",
          color: cat.color ?? "",
          protected: cat.protected,
          showTopLevel: !!cat.showTopLevel,
          description: cat.description,
        }
      : {
          name: "",
          prefix: "",
          color: "#3584e4",
          protected: false,
          showTopLevel: false,
        };
    this.rules = cat
      ? svc
          .getRules()
          .filter((r) => r.categoryId === cat.id)
          .map((r) => ({ ...r, key: r.id }))
      : [];
    this.original = this.snapshot();
  }

  get isNew(): boolean {
    return this.categoryId === null;
  }

  get builtin(): TagCategory["builtin"] {
    return this.svc.getCategories().find((c) => c.id === this.categoryId)
      ?.builtin;
  }

  private snapshot(): string {
    return JSON.stringify([this.fields, this.rules]);
  }

  get dirty(): boolean {
    return this.snapshot() !== this.original;
  }

  /**
   * A new category's prefix is also its first rule (ADR 0002): keep one
   * "Starts with" rule in step with the prefix while the category is new.
   */
  setPrefix(prefix: string): void {
    const before = this.fields.prefix ?? "";
    this.fields.prefix = prefix;
    if (!this.isNew) return;
    const auto = this.rules.find(
      (r) => r.kind === "prefix" && r.pattern === before && !r.id,
    );
    if (auto && before) {
      if (prefix) auto.pattern = prefix;
      else this.rules = this.rules.filter((r) => r !== auto);
    } else if (prefix) {
      this.rules.unshift(this.newRule("prefix", prefix));
    }
  }

  private newRule(kind: CategoryRuleKind, pattern = ""): DraftRule {
    return {
      key: `new-${++localKey}`,
      kind,
      pattern,
      caseSensitive: kind === "prefix",
      enabled: true,
    };
  }

  addRule(kind: CategoryRuleKind = "prefix"): DraftRule {
    const r = this.newRule(kind);
    this.rules.push(r);
    return r;
  }

  removeRule(key: string): void {
    this.rules = this.rules.filter((r) => r.key !== key);
  }

  updateRule(key: string, patch: Partial<Omit<DraftRule, "key" | "id">>): void {
    const r = this.rules.find((x) => x.key === key);
    if (r) Object.assign(r, patch);
  }

  moveRule(key: string, by: -1 | 1): void {
    const i = this.rules.findIndex((r) => r.key === key);
    const j = i + by;
    if (i < 0 || j < 0 || j >= this.rules.length) return;
    [this.rules[i], this.rules[j]] = [this.rules[j], this.rules[i]];
  }

  private asRule(r: DraftRule): CategoryRule {
    return {
      id: r.id ?? r.key,
      // previewRule only counts rules of a known category; matching itself
      // does not depend on which one, so a new draft borrows the first
      categoryId:
        this.categoryId ?? this.svc.getCategories()[0]?.id ?? "__new__",
      kind: r.kind,
      pattern: r.pattern,
      caseSensitive: r.caseSensitive,
      enabled: r.enabled,
    };
  }

  /** Why the rule cannot be saved, or null. */
  ruleError(r: DraftRule): string | null {
    if (usesPattern(r.kind) && !r.pattern) return "Enter a pattern";
    try {
      validateRule(this.asRule(r));
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }

  errors(): string[] {
    const out: string[] = [];
    if (!this.fields.name.trim()) out.push("The category needs a name");
    if (this.fields.color && !/^#[0-9a-f]{6}$/i.test(this.fields.color))
      out.push("The colour must look like #3584E4");
    for (const r of this.rules) {
      const e = this.ruleError(r);
      if (e) out.push(`${kindLabel(r.kind)} ${r.pattern}: ${e}`);
    }
    return out;
  }

  /** Tags the rule matches on its own (null if invalid). Cached per rule. */
  matchCount(r: DraftRule): number | null {
    if (this.ruleError(r)) return null;
    const key = JSON.stringify([r.kind, r.pattern, r.caseSensitive]);
    if (!this.matchCache.has(key)) {
      const { id: _id, ...rule } = this.asRule(r);
      void _id;
      this.matchCache.set(key, this.svc.previewRule(rule).matches.length);
    }
    return this.matchCache.get(key)!;
  }

  /** First tag the rule matches, as an example. */
  example(r: DraftRule): string | null {
    if (this.ruleError(r)) return null;
    const { id: _id, ...rule } = this.asRule(r);
    void _id;
    return this.svc.previewRule(rule).matches[0] ?? null;
  }

  /** "Test a tag": the enabled draft rules that match the name. */
  testTag(name: string): DraftRule[] {
    if (!name) return [];
    const view = this.svc.getTag(name);
    const ctx = {
      zoteroTypes: view?.zoteroTypes ?? [],
      likelyImported: view
        ? view.likelyImportedReasons.length > 0
        : likelyImportedReasons(name, this.svc.getSettings().connectingWords)
            .length > 0,
    };
    return this.rules.filter(
      (r) => !this.ruleError(r) && ruleMatches(this.asRule(r), name, ctx),
    );
  }

  /** Write the draft. Returns the category id. */
  async save(): Promise<string> {
    const errs = this.errors();
    if (errs.length) throw new Error(errs.join("; "));
    const f = {
      name: this.fields.name.trim(),
      prefix: this.fields.prefix || undefined,
      color: this.fields.color || undefined,
      protected: this.fields.protected,
      showTopLevel: this.fields.showTopLevel || undefined,
      description: this.fields.description,
    };
    let id = this.categoryId;
    if (id === null) {
      // without prefix: the draft's rules already carry it
      id = (await this.svc.createCategory({ ...f, prefix: undefined })).id;
      if (f.prefix) await this.svc.updateCategory(id, { prefix: f.prefix });
    } else {
      await this.svc.updateCategory(id, f);
    }
    const existing = this.svc.getRules().filter((r) => r.categoryId === id);
    const keep = new Set(this.rules.filter((r) => r.id).map((r) => r.id));
    for (const r of existing)
      if (!keep.has(r.id)) await this.svc.deleteRule(r.id);
    const ids: string[] = [];
    for (const r of this.rules) {
      const body = {
        kind: r.kind,
        pattern: usesPattern(r.kind) ? r.pattern : "",
        caseSensitive: r.caseSensitive,
        enabled: r.enabled,
      };
      if (r.id) {
        await this.svc.updateRule(r.id, body);
        ids.push(r.id);
      } else {
        const created = await this.svc.createRule({ ...body, categoryId: id });
        r.id = created.id;
        ids.push(created.id);
      }
    }
    // keep other categories' rules in place; this category's in draft order
    const all = this.svc.getRules().map((r) => r.id);
    const mine = new Set(ids);
    const slots = all
      .map((rid, i) => (mine.has(rid) ? i : -1))
      .filter((i) => i >= 0);
    const order = [...all];
    slots.forEach((slot, k) => (order[slot] = ids[k]));
    await this.svc.reorderRules(order);
    this.original = this.snapshot();
    return id;
  }
}
