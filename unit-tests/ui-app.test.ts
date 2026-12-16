// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TagDeclutterService } from "../src/backend/service";
import { MemoryLibrary, MemoryStorage } from "../src/backend/testing/memory";
import { App } from "../src/ui/dom/app";

let svc: TagDeclutterService;
let app: App;
let root: HTMLElement;

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(cond: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error("timed out");
    await tick(10);
  }
}
const $ = (sel: string) => root.querySelector(sel) as HTMLElement;
const $$ = (sel: string) => [...root.querySelectorAll(sel)] as HTMLElement[];
const text = (sel: string) => $(sel)?.textContent ?? "";
function button(label: string | RegExp, scope: ParentNode = root): HTMLElement {
  const b = [...scope.querySelectorAll("button, a, [role=button]")].find(
    (el) =>
      typeof label === "string"
        ? el.textContent?.trim() === label
        : label.test(el.textContent ?? ""),
  ) as HTMLElement | undefined;
  if (!b) throw new Error(`no button ${label}`);
  return b;
}
function rowEl(name: string): HTMLElement {
  const r = $$(".td-vt-row").find(
    (el) =>
      el.getAttribute("title") === name ||
      el.querySelector(".td-col-name")?.getAttribute("title") === name,
  );
  if (!r) throw new Error(`no row ${name}`);
  return r;
}
function mousedown(el: Element, opts: MouseEventInit = {}) {
  el.dispatchEvent(
    new MouseEvent("mousedown", { bubbles: true, button: 0, ...opts }),
  );
}
async function confirmDialog(ok = true) {
  await until(() => !!$(".td-modal"));
  const modal = $(".td-modal");
  const btn = ok
    ? (modal.querySelector(
        ".td-modal-buttons button:last-child",
      ) as HTMLElement)
    : button("Cancel", modal);
  btn.click();
  await tick(60);
}

beforeEach(async () => {
  const lib = new MemoryLibrary()
    .addItem(1, ["adherence", "Medication Adherence", "@SR-PrEP/outcome"])
    .addItem(2, [
      "Adherence",
      "Medication Adherence/statistics & numerical data",
    ])
    .addItem(3, ["adhérence", "HIV/PrEP/adherence"])
    .addItem(4, ["adhérence", "cohort"]);
  for (let i = 0; i < 400; i++) lib.addItem(100 + i, [`filler tag ${i}`]);
  svc = new TagDeclutterService(lib, new MemoryStorage());
  await svc.init();
  await svc.createCategory({
    name: "Projects",
    prefix: "@",
    protected: false,
    showTopLevel: true,
  });
  document.body.innerHTML = "<div id='td-root' style='height:800px'></div>";
  root = document.getElementById("td-root")!;
  app = new App({ service: svc, libraryName: "Personal library" }, root);
  await until(() => app.queue.status === "done");
  await tick(80);
});

afterEach(() => app.dispose());

describe("the tag browser", () => {
  it("draws only a window of rows, with counts from the data", () => {
    expect(text(".td-bottom-right")).toBe("408 tags");
    expect($$(".td-vt-row").length).toBeLessThan(80);
    expect($$(".td-vt-row").length).toBeGreaterThan(20);
    expect(text(".td-sidebar")).toContain("@SR-PrEP");
  });

  it("filters by category from the left pane and by search", async () => {
    button(/^Projects@/).click();
    await tick();
    expect(text(".td-bottom-right")).toBe("Showing 1 of 1 Projects tags");
    expect(text(".td-inspector")).toContain("Selected category");
    const input = $(".td-search-input") as HTMLInputElement;
    button(/^All tags/).click();
    input.value = "adher";
    input.dispatchEvent(new Event("input"));
    expect(text(".td-bottom-right")).toMatch(/^5 of 408 tags match “adher”/);
  });

  it("merges selected tags from the right pane, then undoes it", async () => {
    const input = $(".td-search-input") as HTMLInputElement;
    input.value = "adh";
    input.dispatchEvent(new Event("input"));
    mousedown($(".td-vt-row[data-index='0'] .cell"));
    mousedown($(".td-vt-row[data-index='1'] .cell"), { ctrlKey: true });
    mousedown($(".td-vt-row[data-index='2'] .cell"), { ctrlKey: true });
    expect(text(".td-inspector")).toContain("3 tags selected");
    expect(text(".td-inspector")).toContain("4 items will carry this tag");
    const label = ($(".td-merge input") as HTMLInputElement).value;
    expect(label).toBe("Adhérence"); // Title Case of the most used spelling
    button("Merge 3 tags").click();
    await confirmDialog();
    await until(() => !svc.getTag("adherence"));
    expect(svc.getTag(label)!.itemCount).toBe(4);
    await tick(60);
    expect(text(".td-last-change")).toContain("Merged");
    button("Undo", $(".td-bottombar")).click();
    await confirmDialog();
    await until(() => !!svc.getTag("adherence"));
    expect(svc.getTag("adhérence")!.itemCount).toBe(2);
  });

  it("gives a tag a parent by renaming it, with a live preview", async () => {
    const input = $(".td-search-input") as HTMLInputElement;
    input.value = "cohort";
    input.dispatchEvent(new Event("input"));
    mousedown($(".td-vt-row[data-index='0'] .cell"));
    const parent = $(
      ".td-inspector input[list=td-parent-suggestions]",
    ) as HTMLInputElement;
    parent.value = "Methods";
    parent.dispatchEvent(new Event("input"));
    expect(text(".td-inspector")).toContain("level 2 of 3 max");
    button("Apply").click();
    await confirmDialog();
    await until(() => !!svc.getTag("Methods/cohort"));
  });

  it("refuses to merge a protected tag", async () => {
    const workflow = svc.getCategories().find((c) => c.builtin === "workflow")!;
    await svc.assignCategory(["cohort"], [workflow.id]);
    await tick(60);
    expect(svc.previewMerge(["cohort", "adherence"], "x").blocked.length).toBe(
      1,
    );
  });
});

describe("Edit category…", () => {
  it("opens from the category's menu, flags a bad regex and goes back", async () => {
    button(/^Projects@/).dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        clientX: 50,
        clientY: 50,
      }),
    );
    button("Edit category…").click();
    await tick();
    expect(text(".td-editor-title")).toBe("Edit category");
    expect(
      $(".td-inspector").offsetParent === null || $(".td-editing-category"),
    ).toBeTruthy();
    button("+ Add rule").click();
    const kinds = $$(".td-rule-row select");
    const kind = kinds[kinds.length - 1] as HTMLSelectElement;
    kind.value = "regex";
    kind.dispatchEvent(new Event("change"));
    const patterns = $$(".td-rule-row .td-pattern");
    const pat = patterns[patterns.length - 1] as HTMLInputElement;
    pat.value = "([";
    pat.dispatchEvent(new Event("change"));
    expect(text(".td-rules")).toMatch(/Invalid regular expression/);
    expect((button("Save") as HTMLButtonElement).disabled).toBe(true);
    button("Back to tags").click();
    await until(() => !!$(".td-modal"));
    button("Discard", $(".td-modal")).click();
    await tick();
    expect($(".td-editor")).toBeNull();
  });
});

describe("the review queue", () => {
  it("shows one group, merges it with M and counts it", async () => {
    button(/^Review queue/).click();
    expect(text(".td-queue-header")).toMatch(/Group 1 of \d+/);
    const group = text(".td-group-title");
    expect(group).toBeTruthy();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "m", bubbles: true }),
    );
    await until(() => app.queue.counts().merged === 1);
    await tick(60);
    expect(text(".td-queue-header")).toContain("1 merged");
    button("Tag browser").click();
    expect($(".td-browser")).toBeTruthy();
  });
});
