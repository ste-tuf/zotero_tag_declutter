// Builds the browser preview of the window: .scaffold/preview/index.html
import { build } from "esbuild";
import { copyFileSync, mkdirSync } from "node:fs";

const out = ".scaffold/preview";
mkdirSync(out, { recursive: true });
await build({
  entryPoints: ["preview/main.ts"],
  bundle: true,
  format: "iife",
  target: "es2022",
  outfile: `${out}/preview.js`,
  logLevel: "warning",
  tsconfigRaw: {},
});
copyFileSync("preview/index.html", `${out}/index.html`);
copyFileSync("addon/content/window.css", `${out}/window.css`);
console.log(`Preview: ${out}/index.html`);

if (process.argv.includes("--snapshots")) {
  await build({
    entryPoints: ["preview/snapshot.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    outfile: `${out}/snapshot.mjs`,
    packages: "external",
    tsconfigRaw: {},
    logLevel: "warning",
  });
  await import(`${process.cwd()}/${out}/snapshot.mjs`);
}
