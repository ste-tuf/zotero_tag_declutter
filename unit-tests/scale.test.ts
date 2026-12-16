import { describe, expect, it } from "vitest";
import { TagDeclutterService } from "../src/backend/service";
import {
  HashEmbedder,
  MemoryLibrary,
  MemoryStorage,
} from "../src/backend/testing/memory";

// Library shaped like the real one: ~10k imported headings, ~1k own tags,
// 10k items with ~25 tags each.
function bigLibrary() {
  let seed = 42; // mulberry32
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const words = Array.from(
    { length: 3000 },
    (_, i) => `w${i.toString(36)}x${(i * 7919) % 997}`,
  );
  const mesh = Array.from({ length: 10_000 }, (_, i) =>
    i % 5 === 0
      ? `${words[i % 3000]} of ${words[(i * 3) % 3000]} q${i.toString(36)}`
      : `${words[i % 3000]} ${words[(i * 11) % 3000]} q${i.toString(36)}`,
  );
  const own = Array.from(
    { length: 1000 },
    (_, i) => `#topic ${words[(i * 13) % 3000]}`,
  );
  const lib = new MemoryLibrary();
  for (let id = 1; id <= 10_000; id++) {
    const tags = new Set<string | [string, 0 | 1]>();
    for (let k = 0; k < 22; k++)
      tags.add(mesh[Math.floor(rand() * mesh.length)]);
    for (let k = 0; k < 3; k++) tags.add(own[Math.floor(rand() * own.length)]);
    lib.addItem(id, [...tags]);
  }
  return lib;
}

describe("scale", () => {
  it("handles ~11k tags and 10k items in reasonable time", async () => {
    const lib = bigLibrary();
    const svc = new TagDeclutterService(lib, new MemoryStorage());
    let t = Date.now();
    await svc.init();
    const initMs = Date.now() - t;
    expect(svc.getStats().tags).toBeGreaterThan(10_000);

    t = Date.now();
    svc.getTags({ text: "of", sort: "count" });
    const queryMs = Date.now() - t;

    await svc.setEmbedder(new HashEmbedder(384));
    t = Date.now();
    const groups = await svc.findSimilar({ categoryIds: [null] });
    const similarMs = Date.now() - t;

    t = Date.now();
    await svc.findSimilar({ signals: { meaning: false } });
    const allSpellingCoocMs = Date.now() - t;

    console.log({
      initMs,
      queryMs,
      similarMs,
      allSpellingCoocMs,
      groups: groups.length,
    });
    expect(initMs).toBeLessThan(5000);
    expect(allSpellingCoocMs).toBeLessThan(30_000);
  }, 120_000);
});
