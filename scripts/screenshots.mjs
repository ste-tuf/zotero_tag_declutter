// Screenshots of the browser preview for the README: docs/images/*.png.
// Needs Chrome or Chromium; set CHROME to its path if it is not found.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SHOTS = {
  "tag-browser": "search=adher&select=adherence",
  "review-queue": "queue=1&group=adherence",
  "edit-category": "edit=Imported",
  "dark-theme": "dark&search=adher&select=adherence",
};
// shots whose name contains "dark" are taken with the browser in dark mode
const DARK_FLAGS = [
  "--force-dark-mode",
  "--blink-settings=preferredColorScheme=0",
];
const OUT = "docs/images";

function findChrome() {
  const names = [
    process.env.CHROME,
    "chromium-browser",
    "chromium",
    "google-chrome",
    "google-chrome-stable",
  ].filter(Boolean);
  for (const name of names)
    if (spawnSync(name, ["--version"], { stdio: "ignore" }).status === 0)
      return name;
  throw new Error("Chrome/Chromium not found: set CHROME to its path");
}

execFileSync(process.execPath, ["scripts/preview.mjs"], { stdio: "inherit" });
const chrome = findChrome();
const page = pathToFileURL(resolve(".scaffold/preview/index.html")).href;
mkdirSync(OUT, { recursive: true });

for (const [name, query] of Object.entries(SHOTS)) {
  const file = `${OUT}/${name}.png`;
  const run = spawnSync(
    chrome,
    [
      "--headless",
      "--hide-scrollbars",
      "--force-device-scale-factor=2",
      "--window-size=1280,800",
      "--virtual-time-budget=3000",
      ...(name.includes("dark") ? DARK_FLAGS : []),
      `--screenshot=${resolve(file)}`,
      `${page}?${query}`,
    ],
    { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8" },
  );
  if (run.status !== 0) {
    console.error(run.stderr);
    throw new Error(`screenshot ${name} failed`);
  }
  console.log(`Wrote ${file}`);
}
