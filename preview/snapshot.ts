/**
 * Renders preview states in happy-dom and writes them as static HTML, for
 * screenshots without a scripted browser: `npm run preview:snapshots`.
 */
import { Window } from "happy-dom";
import { writeFileSync } from "node:fs";

const SCENARIOS: Record<string, string> = {
  main: "search=adher&select=adherence,Adherence,adhérence",
  one: "search=adherence&select=adherence",
  category: "scope=Imported&menu=Imported",
  edit: "edit=Imported",
  queue: "queue=1&group=adherence",
  history: "history=1",
};

async function render(name: string, query: string) {
  const win = new Window({
    url: "http://localhost/",
    width: 1280,
    height: 800,
  });
  const g = globalThis as Record<string, unknown>;
  g.__SNAPSHOT__ = true;
  for (const k of [
    "document",
    "Event",
    "MouseEvent",
    "KeyboardEvent",
    "HTMLElement",
    "Node",
  ])
    g[k] = (win as unknown as Record<string, unknown>)[k];
  g.window = win;
  win.document.body.innerHTML = '<div id="td-root"></div>';
  const { start } = await import("./main");
  const app = await start(
    win.document.getElementById("td-root") as unknown as HTMLElement,
    new URLSearchParams(query),
  );
  await new Promise((r) => setTimeout(r, 300));
  // properties are not serialised: copy them to attributes
  for (const el of win.document.querySelectorAll("input")) {
    const i = el as unknown as HTMLInputElement;
    if (i.type === "checkbox" || i.type === "radio")
      i.toggleAttribute("checked", i.checked);
    else i.setAttribute("value", i.value);
  }
  for (const el of win.document.querySelectorAll("select")) {
    const s = el as unknown as HTMLSelectElement;
    [...s.options].forEach((o, k) =>
      o.toggleAttribute("selected", k === s.selectedIndex),
    );
  }
  for (const el of win.document.querySelectorAll("textarea"))
    el.textContent = (el as unknown as HTMLTextAreaElement).value;
  writeFileSync(
    `.scaffold/preview/snap-${name}.html`,
    `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="window.css"></head><body>${win.document.body.innerHTML}</body></html>`,
  );
  app.dispose();
  await win.happyDOM.close();
}

for (const [name, q] of Object.entries(SCENARIOS)) await render(name, q);
console.log("snapshots written to .scaffold/preview/");
