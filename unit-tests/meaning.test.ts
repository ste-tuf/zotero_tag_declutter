import { describe, expect, it } from "vitest";
import { meaningPairs, type PairMap } from "../src/backend/similarity/signals";

/** Clusters of near-duplicate unit vectors around random centres. */
function clustered(n: number, dim: number, noise: number) {
  let seed = 7;
  const r = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647 - 0.5;
  };
  const unit = (v: Float32Array) => {
    const k = Math.hypot(...v);
    return v.map((x) => x / k);
  };
  const centres = Array.from({ length: Math.ceil(n / 4) }, () =>
    unit(new Float32Array(dim).map(r)),
  );
  return Array.from({ length: n }, (_, i) =>
    unit(centres[i % centres.length].map((x) => x + noise * r())),
  );
}

describe("meaning pairs", () => {
  it("LSH filtering finds the same pairs as the exact scan", async () => {
    const vecs = clustered(1200, 64, 0.06);
    const names = vecs.map((_, i) => `t${i}`);
    const exact: PairMap = new Map();
    const lsh: PairMap = new Map();
    await meaningPairs(names, vecs, exact, { minCosine: 0.85, exactUpTo: 1e9 });
    await meaningPairs(names, vecs, lsh, { minCosine: 0.85, exactUpTo: 0 });
    expect(exact.size).toBeGreaterThan(500);
    const missed = [...exact.keys()].filter((k) => !lsh.has(k));
    // allow a tiny miss rate right at the threshold
    expect(missed.length / exact.size).toBeLessThan(0.005);
    expect([...lsh.keys()].every((k) => exact.has(k))).toBe(true);
  });
});
