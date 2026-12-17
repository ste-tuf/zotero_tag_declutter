import { describe, expect, it } from "vitest";
import { Config } from "zotero-plugin-scaffold";
import config from "../zotero-plugin.config";
import pkg from "../package.json";

// The config as the build uses it: the scaffold fills {{owner}} and {{repo}}
// from package.json repository.url, and {{version}} and {{xpiName}}.
const resolved = await Config.loadConfig();

describe("release config", () => {
  it("checks for updates at the update.json of the latest GitHub release", () => {
    expect(resolved.updateURL).toBe(
      "https://github.com/ste-tuf/zotero_tag_declutter/releases/latest/download/update.json",
    );
  });

  it("names the XPI after the version and links it from its release", () => {
    expect(config.xpiName).toBe(`tag-declutter-v${pkg.version}`);
    expect(resolved.xpiDownloadLink).toBe(
      `https://github.com/ste-tuf/zotero_tag_declutter/releases/download/v${pkg.version}/tag-declutter-v${pkg.version}.xpi`,
    );
  });

  it("puts no build time in the add-on files", () => {
    expect(config.build?.define).not.toHaveProperty("buildTime");
  });

  it("leaves update_hash to the re-pack step, not the scaffold", () => {
    expect(config.build?.makeUpdateJson?.hash).toBe(false);
  });
});
