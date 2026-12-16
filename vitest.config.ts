import { defineConfig } from "vitest/config";

// Unit tests for the pure backend (no Zotero). Tests that need Zotero live in
// test/ and run with `npm run test:zotero`.
export default defineConfig({
  test: {
    include: ["unit-tests/**/*.test.ts"],
    environment: "node",
  },
});
