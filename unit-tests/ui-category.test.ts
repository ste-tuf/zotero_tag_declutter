import { beforeEach, describe, expect, it } from "vitest";
import { IMPORTED_CATEGORY_ID } from "../src/backend/model/pluginData";
import { TagDeclutterService } from "../src/backend/service";
import { MemoryLibrary, MemoryStorage } from "../src/backend/testing/memory";
import { CategoryDraft } from "../src/ui/model/categoryDraft";

let svc: TagDeclutterService;

beforeEach(async () => {
  const lib = new MemoryLibrary()
    .addItem(1, ["Methods/RCT", "Methods/Cohort", "*Air Pollution"])
    .addItem(2, [["Humans", 1], "my topic"]);
  svc = new TagDeclutterService(lib, new MemoryStorage());
  await svc.init();
});

describe("a new category", () => {
  it("turns its prefix into its first rule and saves both", async () => {
    const d = new CategoryDraft(svc, null);
    d.fields.name = "Methods";
    d.setPrefix("M");
    d.setPrefix("Methods/");
    expect(d.rules).toHaveLength(1);
    expect(d.rules[0]).toMatchObject({ kind: "prefix", pattern: "Methods/" });
    expect(d.matchCount(d.rules[0])).toBe(2);
    const id = await d.save();
    expect(
      svc
        .getTags({ categoryId: id })
        .map((v) => v.name)
        .sort(),
    ).toEqual(["Methods/Cohort", "Methods/RCT"]);
    expect(svc.getRules().filter((r) => r.categoryId === id)).toHaveLength(1);
  });

  it("cannot be saved without a name", async () => {
    const d = new CategoryDraft(svc, null);
    expect(d.errors()).toContain("The category needs a name");
    await expect(d.save()).rejects.toThrow(/name/);
  });
});

describe("editing a category's rules", () => {
  it("shows an invalid regular expression inline and refuses to save", () => {
    const d = new CategoryDraft(svc, IMPORTED_CATEGORY_ID);
    const r = d.addRule("regex");
    d.updateRule(r.key, { pattern: "([" });
    expect(d.ruleError(r)).toMatch(/Invalid regular expression/);
    expect(d.matchCount(r)).toBeNull();
    expect(d.errors().length).toBe(1);
  });

  it("says which rule matches a test tag", () => {
    const d = new CategoryDraft(svc, IMPORTED_CATEGORY_ID);
    expect(d.testTag("Humans").map((r) => r.kind)).toEqual(["zoteroAutomatic"]);
    expect(d.testTag("*Air Pollution").map((r) => r.pattern)).toEqual(["*"]);
    expect(d.testTag("my topic")).toEqual([]);
  });

  it("deletes, adds and reorders rules on save, and is clean after", async () => {
    const d = new CategoryDraft(svc, IMPORTED_CATEGORY_ID);
    const star = d.rules.find((r) => r.pattern === "*")!;
    d.removeRule(star.key);
    const r = d.addRule("exact");
    d.updateRule(r.key, { pattern: "my topic" });
    d.moveRule(r.key, -1);
    expect(d.dirty).toBe(true);
    await d.save();
    expect(d.dirty).toBe(false);
    const mine = svc
      .getRules()
      .filter((x) => x.categoryId === IMPORTED_CATEGORY_ID);
    expect(mine.map((x) => x.pattern)).not.toContain("*");
    expect(mine[mine.length - 2].pattern).toBe("my topic");
    expect(svc.getTag("my topic")!.categoryIds).toEqual([IMPORTED_CATEGORY_ID]);
    expect(svc.getTag("*Air Pollution")!.categoryIds).toEqual([]);
  });

  it("saves the sidebar and protection settings", async () => {
    const d = new CategoryDraft(svc, IMPORTED_CATEGORY_ID);
    d.fields.showTopLevel = true;
    d.fields.protected = true;
    await d.save();
    const c = svc.getCategories().find((x) => x.id === IMPORTED_CATEGORY_ID)!;
    expect(c.showTopLevel).toBe(true);
    expect(c.protected).toBe(true);
  });
});
