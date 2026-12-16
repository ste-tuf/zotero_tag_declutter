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
