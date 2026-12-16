import { beforeEach, describe, expect, it } from "vitest";
import { TagDeclutterService } from "../src/backend/service";
import { MemoryLibrary, MemoryStorage } from "../src/backend/testing/memory";

let lib: MemoryLibrary;
let svc: TagDeclutterService;

beforeEach(async () => {
  lib = new MemoryLibrary()
    .addItem(1, ["Methods/RCT", "HIV Infections/drug therapy", "adherence"])
    .addItem(2, ["HIV Infections", "@SR-PrEP/Outcomes", "HIV", "HIV/PrEP"])
    .addItem(3, ["adherence/self-report", "Methods", "cohort"]);
  svc = new TagDeclutterService(lib, new MemoryStorage());
  await svc.init();
});

describe("a `/` is hierarchy in every tag name", () => {
  it("reads the parent from the path before the last `/`", () => {
    expect(svc.getTag("Methods/RCT")!.parent).toBe("Methods");
    expect(svc.getTag("HIV Infections/drug therapy")!.parent).toBe(
      "HIV Infections",
    );
    expect(svc.getTag("@SR-PrEP/Outcomes")!.parent).toBe("@SR-PrEP");
    expect(svc.getTag("adherence")!.parent).toBeNull();
  });

  it("shows a Project's tags under the Project's top level", () => {
    const top = svc.getHierarchy().find((n) => n.name === "@SR-PrEP")!;
    expect(top.exists).toBe(false);
    expect(top.children.map((c) => c.name)).toEqual(["@SR-PrEP/Outcomes"]);
    const mesh = svc.getHierarchy().find((n) => n.name === "HIV Infections")!;
    expect(mesh.children.map((c) => c.name)).toEqual([
      "HIV Infections/drug therapy",
    ]);
  });
});

describe("giving a tag a parent renames it (ADR 0005)", () => {
  it("renames the tag under the parent path, in History, undoable", async () => {
    const entry = await svc.setParent("cohort", "HIV/PrEP");
    expect(lib.tagMap()["HIV/PrEP/cohort"]).toEqual([3]);
    expect(lib.tagMap()["cohort"]).toBeUndefined();
    expect(svc.getTag("HIV/PrEP/cohort")!.parent).toBe("HIV/PrEP");
    expect(svc.getHistory()[0]).toMatchObject({ id: entry.id });
    await svc.undo(entry.id);
    expect(lib.tagMap()["cohort"]).toEqual([3]);
    expect(lib.tagMap()["HIV/PrEP/cohort"]).toBeUndefined();
  });

  it("removing the parent keeps only the last segment of the name", async () => {
    await svc.setParent("Methods/RCT", null);
    expect(lib.tagMap()["RCT"]).toEqual([1]);
    expect(svc.getTag("RCT")!.parent).toBeNull();
  });

  it("refuses to put a tag under itself or one of its descendants", async () => {
    await expect(svc.setParent("HIV", "HIV/PrEP")).rejects.toThrow(/loop/);
    await expect(svc.setParent("HIV", "HIV")).rejects.toThrow(/loop/);
    expect(lib.tagMap()["HIV"]).toEqual([2]);
  });
});

describe("a name has at most three levels", () => {
  it("refuses a rename or a parent that would make a fourth level", async () => {
    expect(svc.previewRename("cohort", "A/B/C/cohort").blocked).toEqual([
      { tag: "A/B/C/cohort", reason: expect.stringMatching(/three levels/) },
    ]);
    await expect(svc.rename("cohort", "A/B/C/cohort")).rejects.toThrow(
      /three levels/,
    );
    // a Project's top level counts as a level
    await expect(
      svc.setParent("cohort", "@SR-PrEP/Outcomes/primary"),
    ).rejects.toThrow(/three levels/);
    expect(lib.tagMap()["cohort"]).toEqual([3]);
    await svc.setParent("cohort", "@SR-PrEP/Outcomes");
    expect(lib.tagMap()["@SR-PrEP/Outcomes/cohort"]).toEqual([3]);
  });

  it("refuses a Preferred Label with a fourth level", async () => {
    await expect(svc.merge(["cohort", "adherence"], "A/B/C/D")).rejects.toThrow(
      /three levels/,
    );
    expect(lib.tagMap()["cohort"]).toEqual([3]);
  });
});

describe("a tag's children move with it", () => {
  it("renames the children with their parent, as one undoable change", async () => {
    const entry = await svc.rename("HIV", "HIV Infection");
    expect(lib.tagMap()["HIV Infection"]).toEqual([2]);
    expect(lib.tagMap()["HIV Infection/PrEP"]).toEqual([2]);
    expect(lib.tagMap()["HIV/PrEP"]).toBeUndefined();
    expect(svc.getHistory()).toHaveLength(1);
    await svc.undo(entry.id);
    expect(lib.tagMap()["HIV"]).toEqual([2]);
    expect(lib.tagMap()["HIV/PrEP"]).toEqual([2]);
    expect(lib.tagMap()["HIV Infection/PrEP"]).toBeUndefined();
  });

  it("moves children when the parent is set, and refuses a fourth level below", async () => {
    await expect(svc.setParent("adherence", "HIV/PrEP")).rejects.toThrow(
      /three levels/,
    );
    expect(lib.tagMap()["adherence/self-report"]).toEqual([3]);
    expect(
      svc.previewRename("adherence", "HIV/PrEP/adherence").blocked,
    ).toEqual([
      {
        tag: "adherence/self-report",
        reason: expect.stringMatching(/three levels/),
      },
    ]);
    await svc.setParent("adherence", "Methods");
    expect(lib.tagMap()["Methods/adherence"]).toEqual([1]);
    expect(lib.tagMap()["Methods/adherence/self-report"]).toEqual([3]);
  });

  it("moves the children of merged tags under the Preferred Label", async () => {
    const entry = await svc.merge(["HIV"], "HIV Infections");
    expect(lib.tagMap()["HIV Infections/PrEP"]).toEqual([2]);
    expect(lib.tagMap()["HIV/PrEP"]).toBeUndefined();
    expect(svc.getTag("HIV Infections/PrEP")!.parent).toBe("HIV Infections");
    await svc.undo(entry.id);
    expect(lib.tagMap()["HIV/PrEP"]).toEqual([2]);
    expect(lib.tagMap()["HIV Infections/PrEP"]).toBeUndefined();
  });
});

describe("data saved when a Parent Tag could be set outside the name", () => {
  it("ignores the stored parent: only the name's path counts", async () => {
    const old = JSON.parse(svc.exportData());
    old.data.tagMeta = {
      "Methods/RCT": { parent: "HIV", note: "kept" },
      cohort: { parent: "Methods" },
    };
    await svc.importData(JSON.stringify(old), "replace");
    expect(svc.getTag("Methods/RCT")).toMatchObject({
      parent: "Methods",
      note: "kept",
    });
    expect(svc.getTag("cohort")!.parent).toBeNull();
  });
});
