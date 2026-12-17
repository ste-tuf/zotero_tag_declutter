import { defineConfig } from "zotero-plugin-scaffold";
import pkg from "./package.json";

export default defineConfig({
  source: ["src", "addon"],
  dist: ".scaffold/build",
  name: pkg.config.addonName,
  id: pkg.config.addonID,
  namespace: pkg.config.addonRef,
  // Each GitHub release attaches its own update.json. GitHub redirects
  // releases/latest to the newest non-prerelease release, so installed copies
  // always see the newest version. The scaffold fills {{owner}} and {{repo}}
  // from package.json repository.url.
  updateURL:
    "https://github.com/{{owner}}/{{repo}}/releases/latest/download/update.json",
  // The scaffold does not template xpiName, so build the versioned name here.
  xpiName: `tag-declutter-v${pkg.version}`,
  xpiDownloadLink:
    "https://github.com/{{owner}}/{{repo}}/releases/download/v{{version}}/{{xpiName}}.xpi",

  build: {
    assets: ["addon/**/*.*"],
    define: {
      ...pkg.config,
      author: pkg.author,
      description: pkg.description,
      homepage: pkg.homepage,
      buildVersion: pkg.version,
      // No build time or commit SHA: the XPI must be byte-identical for the
      // same commit (see scripts/repack-xpi.mjs).
    },
    // scripts/repack-xpi.mjs re-packs the XPI after this build, then writes
    // update_hash from the final file.
    makeUpdateJson: { hash: false },
    prefs: {
      prefix: pkg.config.prefsPrefix,
    },
    esbuildOptions: [
      {
        entryPoints: ["src/index.ts"],
        define: {
          // "development" only under `zotero-plugin serve`; never "undefined"
          __env__: JSON.stringify(
            process.env.NODE_ENV === "development"
              ? "development"
              : "production",
          ),
        },
        bundle: true,
        target: "firefox115",
        outfile: `.scaffold/build/addon/content/scripts/${pkg.config.addonRef}.js`,
      },
      {
        // Embedding worker: transformers.js + onnxruntime-web, loaded only
        // when Similar Tags by meaning is used. ESM for a module ChromeWorker.
        entryPoints: ["src/embedding/worker.ts"],
        bundle: true,
        format: "esm",
        target: "firefox128",
        outfile: `.scaffold/build/addon/content/scripts/embedder-worker.mjs`,
        // the "wasm" bundle inlines the WASM factory: no dynamic import()
        alias: { "onnxruntime-web/webgpu": "onnxruntime-web/wasm" },
        // transformers.js references Node modules it never uses in a worker
        external: ["node:*", "fs", "path", "url", "sharp", "onnxruntime-node"],
        define: { "process.env.NODE_ENV": '"production"' },
      },
    ],
  },

  test: {
    waitForPlugin: `() => Zotero.${pkg.config.addonInstance}.data.initialized`,
  },

  // If you need to see a more detailed log, uncomment the following line:
  // logLevel: "trace",
});
