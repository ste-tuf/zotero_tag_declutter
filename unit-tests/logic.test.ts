import { describe, expect, it } from "vitest";
import {
  buildHierarchy,
  buildTagViews,
  likelyImportedReasons,
  resolveParent,
} from "../src/backend/logic/categorize";
import { LibraryIndex } from "../src/backend/logic/libraryIndex";
import {
  DEFAULT_CONNECTING_WORDS,
  editDistance,
  normalizeKey,
  sortedTokenKey,
  titleCase,
} from "../src/backend/logic/text";
import {
  defaultPluginData,
  IMPORTED_CATEGORY_ID,
  parsePluginData,
  WORKFLOW_CATEGORY_ID,
} from "../src/backend/model/pluginData";
import type { TagAssignment } from "../src/backend/model/types";
import { orderRenames } from "../src/backend/service";

const a = (itemID: number, tag: string, type: 0 | 1 = 0): TagAssignment => ({
  itemID,
  itemKey: `K${itemID}`,
  tag,
  type,
  inTrash: false,
});

describe("text", () => {
  it("normalises prefix, case, diacritics, punctuation and plurals", () => {
    expect(normalizeKey("#HIV-Infections")).toBe(normalizeKey("hiv infection"));
    expect(normalizeKey("Épidémiologie")).toBe("epidemiologie");
    expect(sortedTokenKey("Infections, HIV")).toBe(
      sortedTokenKey("HIV infection"),
    );
  });

  it("Title Case keeps acronyms, prefixes and small words", () => {
    expect(titleCase("hiv pre-exposure prophylaxis")).toBe(
      "Hiv Pre-Exposure Prophylaxis",
    );
    expect(titleCase("PrEP uptake in the community")).toBe(
      "PrEP Uptake in the Community",
    );
    expect(titleCase("#mental health/of migrants")).toBe(
      "#Mental Health/Of Migrants",
    );
    expect(titleCase("@Review/quality of life", undefined, ["@Review/"])).toBe(
      "@Review/Quality of Life",
    );
  });

  it("edit distance counts adjacent swaps as one", () => {
    expect(editDistance("cohort", "cohrot")).toBe(1);
    expect(editDistance("kitten", "sitting")).toBe(3);
    expect(editDistance("abc", "xyz", 1)).toBe(2); // capped at max+1
  });

  it("orders chained renames and refuses cycles", () => {
    expect(
      orderRenames([
        ["a", "b"],
        ["b", "c"],
      ]),
    ).toEqual([
      ["b", "c"],
      ["a", "b"],
    ]);
    expect(() =>
      orderRenames([
        ["a", "b"],
        ["b", "a"],
      ]),
    ).toThrow(/cycle/);
  });
});

describe("likely Imported", () => {
  const w = DEFAULT_CONNECTING_WORDS;
  it("warns on connecting words, inverted headings, qualifiers, long headings", () => {
    expect(likelyImportedReasons("Quality of Life", w)).toHaveLength(1);
    expect(likelyImportedReasons("Infections, HIV", w)[0]).toMatch(/inverted/);
    expect(
      likelyImportedReasons("HIV Infections/drug therapy", w).join(),
    ).toMatch(/subheading/);
    expect(likelyImportedReasons("santé des migrants", w)).toHaveLength(1);
  });
  it("does not warn for short or prefixed tags", () => {
    expect(likelyImportedReasons("PrEP", w)).toEqual([]);
    expect(likelyImportedReasons("#Quality of Life", w)).toEqual([]);
    // a connecting word at the start is not a connector
    expect(likelyImportedReasons("of", w)).toEqual([]);
  });
});

describe("categories", () => {
  const index = new LibraryIndex([
    a(1, "Humans", 1),
    a(1, "HIV Infections/drug therapy"),
    a(1, "exclu_titre"),
    a(2, "⭕"),
    a(2, "Niveau de preuve 4"),
    a(2, "#HIV/PrEP"),
    a(3, "#HIV"),
    a(3, "my topic"),
  ]);

  it("default rules recognise Imported and Workflow tags", () => {
    const v = buildTagViews(defaultPluginData(), index);
    expect(v.get("Humans")!.categoryIds).toEqual([IMPORTED_CATEGORY_ID]);
    expect(v.get("HIV Infections/drug therapy")!.categoryIds).toEqual([
      IMPORTED_CATEGORY_ID,
    ]);
    for (const t of ["exclu_titre", "⭕", "Niveau de preuve 4"]) {
      expect(v.get(t)!.categoryIds, t).toEqual([WORKFLOW_CATEGORY_ID]);
      expect(v.get(t)!.protected).toBe(true);
    }
    expect(v.get("my topic")!.categoryIds).toEqual([]);
  });

  it("a manual assignment wins over rules", () => {
    const d = defaultPluginData();
    d.tagMeta["Humans"] = { categoryIds: [] };
    d.tagMeta["my topic"] = { categoryIds: [WORKFLOW_CATEGORY_ID] };
    const v = buildTagViews(d, index);
    expect(v.get("Humans")).toMatchObject({
      categoryIds: [],
      categorySource: "manual",
    });
    expect(v.get("my topic")).toMatchObject({
      categoryIds: [WORKFLOW_CATEGORY_ID],
      protected: true,
    });
  });

  it("a `/` is hierarchy only in prefixed tags", () => {
    const d = defaultPluginData();
    expect(resolveParent(d, "#HIV/PrEP")).toEqual({
      parent: "#HIV",
      source: "path",
    });
    expect(resolveParent(d, "HIV Infections/drug therapy").parent).toBeNull();
    d.projects.push({ id: "p", name: "Review", prefix: "@Review/" });
    expect(resolveParent(d, "@Review/screening").parent).toBeNull();
    expect(resolveParent(d, "@Review/screening/full text").parent).toBe(
      "@Review/screening",
    );
  });

  it("hierarchy shows implied path segments", () => {
    const idx = new LibraryIndex([a(1, "#A/B/C"), a(2, "#X/Y"), a(2, "#X")]);
    const roots = buildHierarchy(buildTagViews(defaultPluginData(), idx), {
      onlyWithChildren: true,
    });
    const A = roots.find((r) => r.name === "#A")!;
    expect(A.exists).toBe(false);
    expect(A.children[0]).toMatchObject({ name: "#A/B", exists: false });
    expect(A.children[0].children[0]).toMatchObject({
      name: "#A/B/C",
      exists: true,
    });
    expect(
      roots.find((r) => r.name === "#X")!.children.map((c) => c.name),
    ).toEqual(["#X/Y"]);
  });
});

describe("plugin data", () => {
  it("round-trips and rejects bad input", () => {
    const d = defaultPluginData();
    expect(parsePluginData(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(() => parsePluginData({ schemaVersion: 2 })).toThrow(
      /schemaVersion/,
    );
    expect(() =>
      parsePluginData({ ...d, rules: [{ ...d.rules[0], categoryId: "nope" }] }),
    ).toThrow(/unknown category/);
  });
});
