import { beforeEach, describe, expect, it } from "vitest";
import { TagDeclutterService } from "../src/backend/service";
import { MemoryLibrary, MemoryStorage } from "../src/backend/testing/memory";
import { BrowserModel } from "../src/ui/model/browserModel";

let svc: TagDeclutterService;
let m: BrowserModel;
let projects: string;

beforeEach(async () => {
  const lib = new MemoryLibrary()
    .addItem(1, ["adherence", "Medication Adherence", "@SR-PrEP/_exclu_x"])
    .addItem(2, [
      "Adherence",
      "Medication Adherence/statistics & numerical data",
    ])
    .addItem(3, ["adhérence", "HIV/PrEP/adherence", "@SR-PrEP/outcome"])
    .addItem(4, ["adhérence", "Adherence to treatment and follow-up"])
    .addItem(5, [["Humans", 1], "@PhD-ch2/aims", "_exclu_titre"]);
  lib.orphanTags.add("unused tag");
  svc = new TagDeclutterService(lib, new MemoryStorage());
  await svc.init();
  projects = (
    await svc.createCategory({
      name: "Projects",
      prefix: "@",
      protected: false,
      showTopLevel: true,
    })
  ).id;
  m = new BrowserModel(svc);
});

const names = () => m.rows().map((r) => r.name);

describe("the tag table's rows", () => {
  it("puts each tag under its nearest `/` ancestor when sorted by name", () => {
    const rows = m.rows();
    const med = rows.findIndex((r) => r.name === "Medication Adherence");
    expect(rows[med].hasChildren).toBe(true);
    expect(rows[med + 1]).toMatchObject({
      name: "Medication Adherence/statistics & numerical data",
      depth: 1,
      label: "statistics & numerical data",
      pathPrefix: "",
    });
  });

  it("shows the parent path in grey when the parent is not a row", () => {
    const row = m.rows().find((r) => r.name === "HIV/PrEP/adherence")!;
    expect(row).toMatchObject({
      depth: 0,
      pathPrefix: "HIV/PrEP/",
      label: "adherence",
    });
  });

  it("hides the children of a collapsed tag", () => {
    m.toggleCollapsed("Medication Adherence");
    expect(names()).not.toContain(
      "Medication Adherence/statistics & numerical data",
    );
    expect(
      m.rows().find((r) => r.name === "Medication Adherence")!.collapsed,
    ).toBe(true);
    m.toggleCollapsed("Medication Adherence");
    expect(names()).toContain(
      "Medication Adherence/statistics & numerical data",
    );
  });

  it("ignores accents when searching", () => {
    m.setText("adher");
    expect(names()).toContain("adhérence");
  });

  it("sorts flat by item count", () => {
    m.setSort({ key: "count", dir: -1 });
    expect(names()[0]).toBe("adhérence");
    expect(m.rows().every((r) => r.depth === 0)).toBe(true);
  });

  it("filters by search text, case-insensitively", () => {
    m.setText("ADHER");
    expect(names()).toEqual(
      expect.arrayContaining(["adherence", "Adherence", "HIV/PrEP/adherence"]),
    );
    expect(names()).not.toContain("Humans");
    expect(m.statusText()).toMatch(/of 13 tags match “ADHER”/);
  });
});

describe("the left pane", () => {
  it("counts every category, all tags and tags in no category", () => {
    const { categories } = m.sidebar();
    const count = (label: string) =>
      categories.find((c) => c.label === label)!.count;
    expect(count("All tags")).toBe(13);
    expect(count("Projects")).toBe(3);
    expect(count("Imported")).toBe(1); // Humans (automatic flag)
  });

  it("lists the top levels of a category that shows them", () => {
    const { sections } = m.sidebar();
    expect(sections).toHaveLength(1);
    expect(sections[0].entries.map((e) => [e.label, e.count])).toEqual([
      ["@PhD-ch2", 1],
      ["@SR-PrEP", 2],
    ]);
  });

  it("shows only a top level's tags when it is selected", () => {
    m.setScope({ kind: "top", categoryId: projects, top: "@SR-PrEP" });
    expect(names()).toEqual(["@SR-PrEP/_exclu_x", "@SR-PrEP/outcome"]);
    expect(m.statusText()).toBe("Showing 2 of 2 @SR-PrEP tags");
  });
});

describe("the filter chips", () => {
  it("counts and shows unused tags", () => {
    expect(m.chipCounts().unused).toBe(1);
    m.setChip("unused");
    expect(names()).toEqual(["unused tag"]);
  });

  it("flags tags that look imported but are not in Imported", () => {
    m.setChip("likelyImported");
    expect(names()).toContain("Adherence to treatment and follow-up");
    expect(names()).not.toContain("Humans");
  });
});

describe("selection", () => {
  it("counts distinct items across the selected tags", () => {
    m.setSelection(["adherence", "Adherence", "adhérence"]);
    expect(m.selectedItemCount()).toBe(4);
    expect(m.statusText()).toMatch(/3 selected$/);
  });

  it("selects every matching row from the data, not the screen", () => {
    m.setText("adher");
    m.selectAll();
    expect(m.selected.size).toBe(m.rows().length);
  });

  it("forgets tags that disappear", async () => {
    m.setSelection(["adherence", "Adherence"]);
    await svc.merge(["adherence", "Adherence"], "Adherence");
    m.invalidate();
    expect([...m.selected]).toEqual(["Adherence"]);
  });
});

describe("renames planned from the right pane", () => {
  it("previews giving a tag a parent, with the new level count", () => {
    const plan = m.planParent(["adherence"], "HIV/PrEP/");
    expect(plan.pairs).toEqual([["adherence", "HIV/PrEP/adherence"]]);
    expect(plan.levels).toBe(3);
    // HIV/PrEP/adherence exists already: use Merge
    expect(plan.preview.blocked[0].reason).toMatch(/Merge/);
  });

  it("refuses a fourth level and a loop", () => {
    expect(
      m.planParent(["Adherence"], "a/b/c").preview.blocked.length,
    ).toBeGreaterThan(0);
    expect(
      m.planParent(["Medication Adherence"], "Medication Adherence/x").preview
        .blocked[0].reason,
    ).toMatch(/loop/);
  });

  it("moves tags into and out of a Project by renaming", () => {
    expect(m.projects()).toEqual(["@PhD-ch2", "@SR-PrEP"]);
    expect(m.planProject(["@SR-PrEP/outcome"], "@PhD-ch2").pairs).toEqual([
      ["@SR-PrEP/outcome", "@PhD-ch2/outcome"],
    ]);
    expect(m.planProject(["@SR-PrEP/outcome"], null).pairs).toEqual([
      ["@SR-PrEP/outcome", "outcome"],
    ]);
    expect(m.planProject(["Adherence"], "@SR-PrEP").pairs).toEqual([
      ["Adherence", "@SR-PrEP/Adherence"],
    ]);
  });
});
