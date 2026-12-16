import { beforeEach, describe, expect, it } from "vitest";
import { TagDeclutterService } from "../src/backend/service";
import { MemoryLibrary, MemoryStorage } from "../src/backend/testing/memory";

let lib: MemoryLibrary;
let svc: TagDeclutterService;

beforeEach(async () => {
  lib = new MemoryLibrary()
    .addItem(1, ["Methods/RCT", "Methods/Cohort"])
    .addItem(2, ["RCT", "my topic"]);
  svc = new TagDeclutterService(lib, new MemoryStorage());
  await svc.init();
});

async function category(name: string, pattern: string, kind = "prefix") {
  const cat = await svc.createCategory({ name, protected: false });
  await svc.createRule({
    categoryId: cat.id,
    kind: kind as "prefix" | "contains",
    pattern,
    caseSensitive: false,
    enabled: true,
  });
  return cat.id;
}

describe("a tag is in every category whose rules match its name", () => {
  it("puts a tag matched by two categories' rules in both", async () => {
    const methods = await category("Methods", "Methods/");
    const trials = await category("Trials", "RCT", "contains");
    expect(svc.getTag("Methods/RCT")!.categoryIds).toEqual([methods, trials]);
    expect(svc.getTag("Methods/Cohort")!.categoryIds).toEqual([methods]);
    expect(svc.getTag("RCT")!.categoryIds).toEqual([trials]);
    expect(svc.getTag("my topic")!.categoryIds).toEqual([]);
  });
});

describe("reading a tag that is in several categories", () => {
  it("finds it under each category and counts it in each", async () => {
    const methods = await category("Methods", "Methods/");
    const trials = await category("Trials", "RCT", "contains");
    const names = (q: { categoryId: string | null }) =>
      svc.getTags(q).map((t) => t.name);
    expect(names({ categoryId: methods })).toEqual([
      "Methods/Cohort",
      "Methods/RCT",
    ]);
    expect(names({ categoryId: trials })).toEqual(["Methods/RCT", "RCT"]);
    expect(names({ categoryId: null })).toEqual(["my topic"]);
    const stats = svc.getStats();
    expect(stats.byCategory[methods]).toBe(2);
    expect(stats.byCategory[trials]).toBe(2);
    expect(stats.uncategorised).toBe(1);
  });
});

describe("a manual assignment wins over rules", () => {
  it("sets the tag's full list of categories, empty for none", async () => {
    const methods = await category("Methods", "Methods/");
    const trials = await category("Trials", "RCT", "contains");
    await svc.assignCategory(["my topic"], [methods, trials]);
    await svc.assignCategory(["Methods/RCT"], [trials]);
    await svc.assignCategory(["RCT"], []);
    expect(svc.getTag("my topic")).toMatchObject({
      categoryIds: [methods, trials],
      categorySource: "manual",
    });
    expect(svc.getTag("Methods/RCT")!.categoryIds).toEqual([trials]);
    expect(svc.getTag("RCT")).toMatchObject({
      categoryIds: [],
      categorySource: "manual",
    });
    await svc.clearManualCategory(["RCT"]);
    expect(svc.getTag("RCT")!.categoryIds).toEqual([trials]);
  });
});

describe("data saved before a tag could be in several categories", () => {
  it("reads a single manual category as a list of one", async () => {
    const methods = await category("Methods", "Methods/");
    const old = JSON.parse(svc.exportData());
    old.data.tagMeta = {
      "my topic": { categoryId: methods },
      "Methods/RCT": { categoryId: null },
    };
    await svc.importData(JSON.stringify(old), "replace");
    expect(svc.getTag("my topic")!.categoryIds).toEqual([methods]);
    expect(svc.getTag("Methods/RCT")).toMatchObject({
      categoryIds: [],
      categorySource: "manual",
    });
  });
});
