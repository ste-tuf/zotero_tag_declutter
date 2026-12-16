import { beforeEach, describe, expect, it } from "vitest";
import { WORKFLOW_CATEGORY_ID } from "../src/backend/model/pluginData";
import {
  ProtectedTagError,
  TagDeclutterService,
  UndoConflictError,
} from "../src/backend/service";
import { VectorCache } from "../src/backend/similarity/vectorCache";
import {
  HashEmbedder,
  MemoryLibrary,
  MemoryStorage,
} from "../src/backend/testing/memory";

let lib: MemoryLibrary;
let store: MemoryStorage;
let svc: TagDeclutterService;

beforeEach(async () => {
  lib = new MemoryLibrary()
    .addItem(1, ["hiv", "HIV infection", "cohort"])
    .addItem(2, ["HIV", "exclu_titre"])
    .addItem(3, ["HIV infection", ["Humans", 1]])
    .addItem(4, ["Cohort", "#HIV", "#HIV/PrEP"])
    .addItem(5, ["hiv"], { inTrash: true });
  store = new MemoryStorage();
  svc = new TagDeclutterService(lib, store);
  await svc.init();
});

describe("reading", () => {
  it("counts items without the trash and saves default data", () => {
    expect(svc.getTag("hiv")!.itemCount).toBe(1);
    expect(store.files.has("data.json")).toBe(true);
    expect(svc.getStats().tags).toBe(9);
  });

  it("previews a rule against the Library", async () => {
    const cat = await svc.createCategory({
      name: "Topic",
      prefix: "#",
      protected: false,
    });
    expect(svc.getTag("#HIV")!.categoryIds).toEqual([cat.id]); // prefix became a rule
    const p = svc.previewRule({
      categoryId: cat.id,
      kind: "contains",
      pattern: "hiv",
      caseSensitive: false,
      enabled: true,
    });
    expect(p.matches).toContain("hiv");
    expect(p.wouldChange).toContain("HIV infection");
    expect(p.wouldChange).not.toContain("#HIV"); // already in Topic
  });

  it("refuses a Parent Tag loop", async () => {
    await svc.setParent("HIV", "HIV infection");
    await expect(svc.setParent("HIV infection", "HIV")).rejects.toThrow(/loop/);
  });
});

describe("merge, Synonyms and Undo", () => {
  it("merges into a Preferred Label, records Synonyms, and undoes exactly", async () => {
    await svc.assignProject(["hiv"], null);
    const before = lib.tagMap();
    const entry = await svc.merge(
      ["hiv", "HIV", "HIV infection"],
      "HIV Infection",
    );
    expect(lib.tagMap()["HIV Infection"]).toEqual([1, 2, 3, 5]);
    expect(lib.tagMap()["hiv"]).toBeUndefined();
    expect(svc.getSynonyms()["HIV Infection"]).toEqual([
      "HIV",
      "HIV infection",
      "hiv",
    ]);
    expect(svc.getHistory()[0]).toMatchObject({
      id: entry.id,
      kind: "merge",
      itemCount: 4,
    });

    await svc.undo(entry.id);
    expect(lib.tagMap()).toEqual(before);
    expect(svc.getSynonyms()).toEqual({});
    expect(svc.getHistory()[1].undoneAt).toBeTruthy();
    expect(svc.getHistory()[0].kind).toBe("undo");
  });

  it("keeps an item that had both names once, and undo restores both", async () => {
    lib.addItem(6, ["hiv", "HIV"]);
    await svc.refresh();
    const before = lib.tagMap();
    const e = await svc.merge(["hiv"], "HIV");
    expect(lib.items.get(6)!.tags.size).toBe(1);
    await svc.undo(e.id);
    expect(lib.tagMap()).toEqual(before);
  });

  it("restores Zotero's automatic flag on undo", async () => {
    const e = await svc.merge(["Humans"], "HIV");
    expect(lib.items.get(3)!.tags.get("HIV")).toBe(1);
    await svc.undo(e.id);
    expect(lib.items.get(3)!.tags.get("Humans")).toBe(1);
  });

  it("suggests merging a Synonym that reappears", async () => {
    await svc.merge(["hiv"], "HIV");
    lib.addItem(7, ["hiv"]);
    await svc.refresh();
    const groups = await svc.findSimilar({
      signals: { spelling: false, cooccurrence: false, meaning: false },
    });
    expect(groups[0].tags.sort()).toEqual(["HIV", "hiv"]);
    expect(groups[0].pairs[0].synonym).toBe(true);
  });

  it("refuses Undo after a later change unless forced", async () => {
    const e1 = await svc.merge(["hiv"], "HIV");
    await svc.rename("HIV", "HIV/AIDS");
    await expect(svc.undo(e1.id)).rejects.toBeInstanceOf(UndoConflictError);
    const preview = await svc.previewUndo(e1.id);
    expect(preview.laterEntries).toHaveLength(1);
    await svc.undo(e1.id, { force: true });
    expect(lib.tagMap()["hiv"]).toEqual([1, 5]);
  });

  it("records what happened when a merge fails partway", async () => {
    lib.failOnRenameCall = 2;
    await expect(svc.merge(["hiv", "HIV infection"], "HIV")).rejects.toThrow(
      /simulated/,
    );
    const h = svc.getHistory()[0];
    expect(h.summary).toMatch(/failed partway/);
    await svc.undo(h.id);
    expect(lib.tagMap()["hiv"]).toEqual([1, 5]);
  });
});

describe("Protected Category", () => {
  it("blocks merge and delete, allows rename", async () => {
    expect(svc.getTag("exclu_titre")!.protected).toBe(true);
    await expect(svc.merge(["exclu_titre"], "HIV")).rejects.toBeInstanceOf(
      ProtectedTagError,
    );
    await expect(svc.merge(["HIV"], "exclu_titre")).rejects.toBeInstanceOf(
      ProtectedTagError,
    );
    await expect(
      svc.deleteTags(["exclu_titre", "cohort"]),
    ).rejects.toBeInstanceOf(ProtectedTagError);
    expect(lib.tagMap()["cohort"]).toEqual([1]); // nothing deleted
    await svc.rename("exclu_titre", "exclu_title");
    expect(lib.tagMap()["exclu_title"]).toEqual([2]);
  });

  it("protects a tag assigned by hand to a protected category", async () => {
    await svc.assignCategory(["cohort"], [WORKFLOW_CATEGORY_ID]);
    await expect(svc.deleteTags(["cohort"])).rejects.toBeInstanceOf(
      ProtectedTagError,
    );
  });

  it("never offers protected tags as Similar Tags", async () => {
    lib.addItem(8, ["exclu_titres"]);
    await svc.refresh();
    const groups = await svc.findSimilar({ signals: { meaning: false } });
    expect(groups.flatMap((g) => g.tags)).not.toContain("exclu_titre");
  });
});

describe("rename", () => {
  it("refuses an existing name and moves metadata", async () => {
    await expect(svc.rename("hiv", "HIV")).rejects.toThrow(/Merge/);
    await svc.setNote("cohort", "study design");
    await svc.rename("cohort", "Cohort Studies");
    expect(svc.getTag("Cohort Studies")!.note).toBe("study design");
  });

  it("applies a category prefix and keeps path children attached", async () => {
    const cat = await svc.createCategory({
      name: "Topic",
      prefix: "#",
      protected: false,
    });
    await svc.applyCategoryPrefix(["cohort"], cat.id);
    expect(lib.tagMap()["#cohort"]).toEqual([1]);
    await svc.merge(["#HIV"], "#HIV infection");
    expect(svc.getTag("#HIV/PrEP")!.parent).toBe("#HIV infection");
  });
});

describe("Similar Tags", () => {
  it("groups spelling variants and suggests a Title Case label", async () => {
    const groups = await svc.findSimilar({
      signals: { meaning: false, cooccurrence: false },
    });
    const g = groups.find((x) => x.tags.includes("cohort"))!;
    expect(g.tags.sort()).toEqual(["Cohort", "cohort"]);
    expect(g.suggestedLabel).toBe("Cohort");
    await svc.dismissSimilar("cohort", "Cohort");
    const again = await svc.findSimilar({
      signals: { meaning: false, cooccurrence: false },
    });
    expect(again.find((x) => x.tags.includes("cohort"))).toBeUndefined();
  });

  it("finds tags that always appear together", async () => {
    for (let i = 10; i < 15; i++)
      lib.addItem(i, ["PrEP", "pre-exposure prophylaxis"]);
    await svc.refresh();
    const groups = await svc.findSimilar({
      signals: { spelling: false, meaning: false },
    });
    const g = groups.find((x) => x.tags.includes("PrEP"))!;
    expect(g.pairs[0].cooccurrence).toMatchObject({ shared: 5, jaccard: 1 });
  });

  it("uses and caches embeddings for meaning", async () => {
    const emb = new HashEmbedder();
    await svc.setEmbedder(emb);
    const groups = await svc.findSimilar({
      signals: { spelling: false, cooccurrence: false },
      meaning: { minCosine: 0.8 },
    });
    expect(
      groups.some((g) => g.pairs.some((p) => p.meaning !== undefined)),
    ).toBe(true);
    expect(store.files.has(VectorCache.fileName("test-hash"))).toBe(true);
    // a new session reads the cache and does not call the model again
    const svc2 = new TagDeclutterService(lib, store);
    await svc2.init();
    const emb2 = new HashEmbedder();
    await svc2.setEmbedder(emb2);
    expect(svc2.getEmbeddingStatus().cachedVectors).toBeGreaterThan(0);
    await svc2.findSimilar({
      signals: { spelling: false, cooccurrence: false },
    });
    expect(emb2.calls).toBe(0);
  });

  it("can be cancelled", async () => {
    const ac = new AbortController();
    ac.abort();
    await expect(svc.findSimilar({}, { signal: ac.signal })).rejects.toThrow(
      /Abort/,
    );
  });
});

describe("export and import", () => {
  it("moves plugin data to another computer", async () => {
    const cat = await svc.createCategory({
      name: "Topic",
      prefix: "#",
      protected: false,
    });
    await svc.merge(["hiv"], "HIV");
    const json = svc.exportData();
    const other = new TagDeclutterService(
      new MemoryLibrary().addItem(1, ["#HIV"]),
      new MemoryStorage(),
    );
    await other.init();
    await other.importData(json, "merge");
    expect(other.getCategories().map((c) => c.id)).toContain(cat.id);
    expect(other.getSynonyms()).toEqual({ HIV: ["hiv"] });
    expect(other.getTag("#HIV")!.categoryIds).toEqual([cat.id]);
  });

  it("keeps a broken data file aside and starts from defaults", async () => {
    const s = new MemoryStorage();
    await s.writeText("data.json", "{not json");
    const broken = new TagDeclutterService(new MemoryLibrary(), s);
    await expect(broken.init()).rejects.toThrow(/defaults loaded/);
    expect(
      [...s.files.keys()].some((k) => k.startsWith("data.json.broken-")),
    ).toBe(true);
  });
});
