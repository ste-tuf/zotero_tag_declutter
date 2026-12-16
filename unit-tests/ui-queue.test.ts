import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TagDeclutterService } from "../src/backend/service";
import { MemoryLibrary, MemoryStorage } from "../src/backend/testing/memory";
import {
  findOptions,
  ReviewQueue,
  similarCounts,
} from "../src/ui/model/reviewQueue";

let svc: TagDeclutterService;
let q: ReviewQueue;

beforeEach(async () => {
  const lib = new MemoryLibrary()
    .addItem(1, ["adherence", "air pollution"])
    .addItem(2, ["Adherence", "Air Pollution"])
    .addItem(3, ["adhérence", "cohort"])
    .addItem(4, ["adhérence", "cohorts"])
    .addItem(5, ["exclu_titre", "exclu_title"]);
  svc = new TagDeclutterService(lib, new MemoryStorage());
  await svc.init();
  q = new ReviewQueue(svc);
  await q.run(findOptions("spelling", { kind: "all" }));
});

const groupTags = () => q.items.map((i) => [...i.group.tags].sort());

describe("the review queue", () => {
  it("finds the groups, never with protected tags", () => {
    expect(q.status).toBe("done");
    expect(groupTags()).toEqual(
      expect.arrayContaining([
        ["Adherence", "adherence", "adhérence"],
        ["Air Pollution", "air pollution"],
      ]),
    );
    expect(groupTags().flat()).not.toContain("exclu_titre");
  });

  it("counts other tags in the same group for the table", () => {
    const counts = similarCounts(q.items.map((i) => i.group));
    expect(counts.get("adherence")).toBe(2);
  });

  it("merges the ticked tags under the chosen label and moves on", async () => {
    q.goTo(q.items.findIndex((i) => i.group.tags.includes("adherence")));
    expect(q.checkedTags().sort()).toEqual([
      "Adherence",
      "adherence",
      "adhérence",
    ]);
    expect(q.preview().itemCount).toBe(4);
    q.labelChoice = "mostUsed";
    expect(q.label()).toBe("adhérence");
    q.labelChoice = "other";
    q.otherLabel = "Adherence (treatment)";
    const at = q.pos;
    await q.merge();
    expect(svc.getTag("Adherence (treatment)")!.itemCount).toBe(4);
    expect(svc.getTag("adherence")).toBeUndefined();
    expect(q.items[at].decision).toBe("merged");
    expect(q.counts()).toEqual({ merged: 1, kept: 0, skipped: 0 });
  });

  it("refuses a merge with fewer than two ticked tags", () => {
    q.goTo(0);
    for (const t of q.checkedTags().slice(1)) q.toggle(t);
    q.labelChoice = "mostUsed";
    expect(q.preview().blocked[0].reason).toMatch(/two tags/);
  });

  it("keeps a group separate so it is not offered again", async () => {
    const i = q.items.findIndex((x) => x.group.tags.includes("cohort"));
    q.goTo(i);
    await q.keepSeparate();
    await q.run(findOptions("spelling", { kind: "all" }));
    expect(groupTags()).not.toContainEqual(["cohort", "cohorts"]);
  });

  it("skips to the next undecided group and knows when it is finished", () => {
    const n = q.items.length;
    for (let i = 0; i < n; i++) q.skip();
    expect(q.counts().skipped).toBe(n);
    expect(q.finished).toBe(true);
  });
});

// Zotero runs the plugin in a sandbox without the DOM's AbortController.
describe("the review queue in Zotero's sandbox", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("finds Similar Tags without AbortController", async () => {
    vi.stubGlobal("AbortController", undefined);
    const fresh = new ReviewQueue(svc);
    await fresh.run(findOptions("spelling", { kind: "all" }));
    expect(fresh.status).toBe("done");
    expect(fresh.items.length).toBeGreaterThan(0);
  });

  it("can still cancel a run", async () => {
    vi.stubGlobal("AbortController", undefined);
    const fresh = new ReviewQueue(svc);
    const run = fresh.run(findOptions("spelling", { kind: "all" }));
    fresh.cancel();
    await run;
    expect(fresh.status).toBe("idle");
    expect(fresh.items).toEqual([]);
  });
});
