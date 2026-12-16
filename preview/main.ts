/**
 * Browser preview of the Tag Declutter window, on an in-memory library
 * shaped like the real one. `npm run preview`, then open
 * .scaffold/preview/index.html. URL parameters pick a state for screenshots:
 * ?search=adher&select=adherence,Adherence  ?scope=Imported  ?edit=Imported
 * ?queue=1  ?menu=Imported  ?dark (with the browser's dark mode)
 */
import { TagDeclutterService } from "../src/backend/service";
import {
  HashEmbedder,
  MemoryLibrary,
  MemoryStorage,
} from "../src/backend/testing/memory";
import { App } from "../src/ui/dom/app";

const MESH = [
  "Humans",
  "Female",
  "Male",
  "Adult",
  "Middle Aged",
  "Aged",
  "Adolescent",
  "Young Adult",
  "Cohort Studies",
  "Prospective Studies",
  "Retrospective Studies",
  "Cross-Sectional Studies",
  "Risk Factors",
  "Pre-Exposure Prophylaxis",
  "HIV Infections",
  "Anti-HIV Agents",
  "Patient Compliance",
  "Medication Adherence",
  "Treatment Adherence and Compliance",
  "Air Pollution",
  "Particulate Matter",
  "Educational Status",
  "Socioeconomic Factors",
  "Attitude of Health Personnel",
  "Homosexuality, Male",
  "Sexual and Gender Minorities",
  "Surveys and Questionnaires",
  "Denmark",
  "France",
  "Infant, Newborn",
  "Pregnancy",
];
const QUALIFIERS = [
  "drug therapy",
  "epidemiology",
  "prevention & control",
  "adverse effects",
  "statistics & numerical data",
  "psychology",
];
const TOPICS = [
  "adherence",
  "Adherence",
  "adhérence",
  "non-adherence",
  "air pollution",
  "Air Pollution",
  "PrEP",
  "prep",
  "systematic review",
  "Systematic Review",
  "systematic reviews",
  "MSM",
  "men who have sex with men",
  "Men Who Have Sex With Men",
  "educational attainment",
  "Educational Attainment",
  "cohort",
  "cohorts",
  "Adherence to treatment and follow-up",
  "Effects of air pollution on cognition",
];

function rand(seed: number) {
  return () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
}

function library(): MemoryLibrary {
  const r = rand(42);
  const lib = new MemoryLibrary();
  const pool: (string | [string, 0 | 1])[] = [];
  for (const m of MESH) {
    pool.push([m, 1]);
    for (const q of QUALIFIERS) if (r() < 0.35) pool.push([`${m}/${q}`, 1]);
    pool.push(`*${m}`);
  }
  for (let i = 0; i < 2400; i++)
    pool.push([`${MESH[i % MESH.length]} Subheading ${i}`, 1]);
  pool.push(
    ...TOPICS,
    "HIV/PrEP",
    "HIV/PrEP/adherence",
    "Methods/RCT",
    "Methods/Cohort",
    "Methods/Qualitative",
  );
  pool.push(
    "@SR-PrEP/adherence-outcome",
    "@SR-PrEP/_exclu_adherence_outcome",
    "@SR-PrEP/included",
    "@PhD-ch2/aims",
    "@PhD-ch2/air pollution",
  );
  pool.push(
    "exclu_titre",
    "exclu_abstract",
    "inclu_fulltext",
    "Niveau de preuve 4",
    "⭕",
  );
  for (let id = 1; id <= 2000; id++) {
    const n = 3 + Math.floor(r() * 12);
    const tags = new Set<string | [string, 0 | 1]>();
    for (let k = 0; k < n; k++)
      tags.add(pool[Math.floor(Math.pow(r(), 2.2) * pool.length)]);
    if (id % 7 === 0) tags.add(["Medication Adherence", 1]).add("adherence");
    if (id % 11 === 0) tags.add("adhérence").add("Adherence");
    lib.addItem(id, [...tags], { title: `A study of things, part ${id}` });
  }
  for (const t of pool) {
    const name = typeof t === "string" ? t : t[0];
    if (![...lib.items.values()].some((it) => it.tags.has(name)))
      lib.addItem(5000 + lib.items.size, [t]);
  }
  for (let i = 0; i < 58; i++) lib.orphanTags.add(`old unused tag ${i}`);
  return lib;
}

export async function start(
  root: HTMLElement,
  params: URLSearchParams,
): Promise<App> {
  const svc = new TagDeclutterService(library(), new MemoryStorage());
  await svc.init();
  await svc.setEmbedder(new HashEmbedder());
  await svc.createCategory({
    name: "Projects",
    prefix: "@",
    protected: false,
    showTopLevel: true,
    color: "#9141ac",
  });
  await svc.createCategory({
    name: "Methods",
    prefix: "Methods/",
    protected: false,
    color: "#33d17a",
  });
  await svc.rename("prep", "hiv prep");
  await svc.rename("hiv prep", "HIV/PrEP/prep");
  const app = new App(
    {
      service: svc,
      libraryName: "Personal library",
      showItem: (id) => console.log("show item", id),
      saveText: async () => true,
      openText: async () => null,
    },
    root,
  );
  const wait = () => new Promise((r) => setTimeout(r, 120));
  while (app.queue.running) await wait();
  await wait();
  const cat = (name: string) =>
    svc.getCategories().find((c) => c.name === name)!;
  if (params.get("scope")) {
    app.model.setScope({ kind: "category", id: cat(params.get("scope")!).id });
    app.browser.refresh();
  }
  if (params.get("search")) {
    const input = document.querySelector(
      ".td-search-input",
    ) as HTMLInputElement;
    input.value = params.get("search")!;
    input.dispatchEvent(new Event("input"));
  }
  if (params.get("select")) {
    app.model.setSelection(params.get("select")!.split(","));
    app.browser.refresh();
  }
  if (params.get("edit")) app.editCategory(cat(params.get("edit")!).id);
  if (params.get("queue")) {
    app.showScreen("queue");
    const g = params.get("group");
    if (g) {
      app.queue.goTo(
        app.queue.items.findIndex((i) => i.group.tags.includes(g)),
      );
      app.refresh();
    }
  }
  if (params.get("menu")) {
    const el = [...document.querySelectorAll(".td-side-item")].find((e) =>
      e.textContent?.startsWith(params.get("menu")!),
    )!;
    const r = el.getBoundingClientRect();
    el.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        clientX: r.left + 140,
        clientY: r.top + 12,
      }),
    );
  }
  if (params.get("history")) void app.showHistory();
  return app;
}

if (
  typeof location !== "undefined" &&
  location.protocol !== "about:" &&
  !(globalThis as { __SNAPSHOT__?: boolean }).__SNAPSHOT__
) {
  void start(
    document.getElementById("td-root")!,
    new URLSearchParams(location.search),
  ).then((app) => {
    (window as unknown as { app: App }).app = app;
  });
}
