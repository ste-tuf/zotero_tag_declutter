import type { LibraryIndex } from "../logic/libraryIndex";
import {
  editSimilarity,
  normalizeKey,
  pairKey,
  sortedTokenKey,
  trigrams,
} from "../logic/text";

/**
 * Cancels long work when `aborted` turns true. Not the DOM's AbortSignal:
 * Zotero runs the plugin in a sandbox without AbortController.
 */
export interface CancelSignal {
  readonly aborted: boolean;
}

/** Lets long loops yield to the UI and be cancelled. */
export interface WorkControl {
  signal?: CancelSignal;
  onProgress?: (phase: string, done: number, total: number) => void;
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));
async function checkpoint(
  ctl: WorkControl | undefined,
  phase: string,
  done: number,
  total: number,
) {
  if (ctl?.signal?.aborted) throw new DOMExceptionLike("Aborted", "AbortError");
  ctl?.onProgress?.(phase, done, total);
  await tick();
}
class DOMExceptionLike extends Error {
  constructor(
    message: string,
    public name: string,
  ) {
    super(message);
  }
}

export type SpellingKind = "same-normalized" | "same-words" | "edit-distance";

export interface SpellingSignal {
  kind: SpellingKind;
  /** 1 for the two "same" kinds, else edit similarity. */
  similarity: number;
}

export interface CooccurrenceSignal {
  /** Items carrying both tags. */
  shared: number;
  /** shared / items carrying either. */
  jaccard: number;
  /** shared / items carrying the rarer tag. */
  containment: number;
}

export interface PairSignals {
  a: string;
  b: string;
  spelling?: SpellingSignal;
  /** Cosine similarity of the embeddings. */
  meaning?: number;
  cooccurrence?: CooccurrenceSignal;
}

export type PairMap = Map<string, PairSignals>;

function pair(map: PairMap, a: string, b: string): PairSignals {
  const k = pairKey(a, b);
  let p = map.get(k);
  if (!p) {
    const [x, y] = a < b ? [a, b] : [b, a];
    map.set(k, (p = { a: x, b: y }));
  }
  return p;
}

// ---------------------------------------------------------------------------
// Spelling
// ---------------------------------------------------------------------------

export interface SpellingOptions {
  /** Minimum edit similarity for the fuzzy step. Default 0.85. */
  minSimilarity?: number;
  /** Keys shorter than this only match when identical. Default 5. */
  minFuzzyLength?: number;
  /** Trigram Dice coefficient a candidate needs before edit distance. Default 0.5. */
  minTrigramDice?: number;
}

export async function spellingPairs(
  names: string[],
  into: PairMap,
  opts: SpellingOptions = {},
  ctl?: WorkControl,
): Promise<void> {
  const minSim = opts.minSimilarity ?? 0.85;
  const minLen = opts.minFuzzyLength ?? 5;
  const minDice = opts.minTrigramDice ?? 0.5;

  // 1. identical keys
  const byKey = new Map<string, string[]>();
  const bySorted = new Map<string, string[]>();
  const keys = names.map((n) => normalizeKey(n));
  names.forEach((n, i) => {
    if (!keys[i]) return;
    (byKey.get(keys[i]) ?? byKey.set(keys[i], []).get(keys[i])!).push(n);
    const s = sortedTokenKey(n);
    (bySorted.get(s) ?? bySorted.set(s, []).get(s)!).push(n);
  });
  for (const group of byKey.values()) {
    for (let i = 0; i < group.length; i++)
      for (let j = i + 1; j < group.length; j++)
        pair(into, group[i], group[j]).spelling = {
          kind: "same-normalized",
          similarity: 1,
        };
  }
  for (const group of bySorted.values()) {
    for (let i = 0; i < group.length; i++)
      for (let j = i + 1; j < group.length; j++) {
        const p = pair(into, group[i], group[j]);
        if (!p.spelling) p.spelling = { kind: "same-words", similarity: 1 };
      }
  }

  // 2. fuzzy: trigram index -> candidates -> edit distance on unique keys
  const uniqueKeys = [...byKey.keys()].filter((k) => k.length >= minLen);
  const grams = uniqueKeys.map((k) => trigrams(k));
  const postings = new Map<string, number[]>();
  grams.forEach((g, i) =>
    g.forEach((t) => (postings.get(t) ?? postings.set(t, []).get(t)!).push(i)),
  );
  // very common trigrams carry no information and cost a lot
  const maxPosting = Math.max(200, Math.floor(uniqueKeys.length / 10));
  const shared = new Map<number, number>();
  for (let i = 0; i < uniqueKeys.length; i++) {
    if (i % 500 === 0) await checkpoint(ctl, "spelling", i, uniqueKeys.length);
    shared.clear();
    for (const t of grams[i]) {
      const list = postings.get(t)!;
      if (list.length > maxPosting) continue;
      for (const j of list) if (j > i) shared.set(j, (shared.get(j) ?? 0) + 1);
    }
    for (const [j, n] of shared) {
      const dice = (2 * n) / (grams[i].size + grams[j].size);
      if (dice < minDice) continue;
      const sim = editSimilarity(uniqueKeys[i], uniqueKeys[j]);
      if (sim < minSim) continue;
      for (const a of byKey.get(uniqueKeys[i])!)
        for (const b of byKey.get(uniqueKeys[j])!) {
          const p = pair(into, a, b);
          if (!p.spelling)
            p.spelling = { kind: "edit-distance", similarity: sim };
        }
    }
  }
}

// ---------------------------------------------------------------------------
// Co-occurrence
// ---------------------------------------------------------------------------

export interface CooccurrenceOptions {
  /** Minimum items carrying both. Default 3. */
  minShared?: number;
  /** Keep the pair if jaccard >= this ... Default 0.5. */
  minJaccard?: number;
  /** ... or containment >= this. Default 0.9. */
  minContainment?: number;
  /** Skip items with more tags than this (bulk-tagged records). Default 150. */
  maxTagsPerItem?: number;
}

export async function cooccurrencePairs(
  index: LibraryIndex,
  names: string[],
  into: PairMap,
  opts: CooccurrenceOptions = {},
  ctl?: WorkControl,
): Promise<void> {
  const minShared = opts.minShared ?? 3;
  const minJ = opts.minJaccard ?? 0.5;
  const minC = opts.minContainment ?? 0.9;
  const maxPer = opts.maxTagsPerItem ?? 150;
  const idOf = new Map<string, number>();
  names.forEach((n) => {
    if (index.count(n) >= minShared) idOf.set(n, idOf.size);
  });
  const nameOf = [...idOf.keys()];
  const N = nameOf.length;
  const counts = new Map<number, number>();
  let done = 0;
  for (const tags of index.itemTags.values()) {
    if (++done % 1000 === 0)
      await checkpoint(ctl, "co-occurrence", done, index.itemTags.size);
    if (tags.size > maxPer) continue;
    const ids: number[] = [];
    for (const t of tags) {
      const id = idOf.get(t);
      if (id !== undefined) ids.push(id);
    }
    ids.sort((x, y) => x - y);
    for (let i = 0; i < ids.length; i++)
      for (let j = i + 1; j < ids.length; j++) {
        const k = ids[i] * N + ids[j];
        counts.set(k, (counts.get(k) ?? 0) + 1);
      }
  }
  for (const [k, shared] of counts) {
    if (shared < minShared) continue;
    const a = nameOf[Math.floor(k / N)];
    const b = nameOf[k % N];
    const ca = index.count(a);
    const cb = index.count(b);
    const jaccard = shared / (ca + cb - shared);
    const containment = shared / Math.min(ca, cb);
    if (jaccard >= minJ || containment >= minC) {
      pair(into, a, b).cooccurrence = { shared, jaccard, containment };
    }
  }
}

// ---------------------------------------------------------------------------
// Meaning (embeddings)
// ---------------------------------------------------------------------------

export interface MeaningOptions {
  /** Minimum cosine similarity. Default 0.85. */
  minCosine?: number;
  /**
   * Above this many tags, candidate pairs are first filtered with 128-bit
   * random-hyperplane signatures (LSH), then checked exactly. Default 2000.
   */
  exactUpTo?: number;
}

function popcount32(x: number): number {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}

const SIG_WORDS = 4; // 128 bits

/** Sign of the dot product with 128 fixed random hyperplanes, per vector. */
function signatures(m: Float32Array, n: number, dim: number): Uint32Array {
  let seed = 0x9e3779b9;
  const gauss = () => {
    // xorshift32 + Box-Muller: deterministic, so results are reproducible
    const u = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return ((seed >>> 0) + 1) / 4294967297;
    };
    return Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u());
  };
  const planes = new Float32Array(SIG_WORDS * 32 * dim).map(gauss);
  const sig = new Uint32Array(n * SIG_WORDS);
  for (let i = 0; i < n; i++) {
    const a = i * dim;
    for (let h = 0; h < SIG_WORDS * 32; h++) {
      const p = h * dim;
      let dot = 0;
      for (let d = 0; d < dim; d++) dot += m[a + d] * planes[p + d];
      if (dot >= 0) sig[i * SIG_WORDS + (h >>> 5)] |= 1 << (h & 31);
    }
  }
  return sig;
}

/** Largest Hamming distance kept for a cosine threshold (mean + 3.5 sd). */
export function hammingBound(minCosine: number, bits = SIG_WORDS * 32): number {
  const p = Math.acos(Math.max(-1, Math.min(1, minCosine))) / Math.PI;
  return Math.ceil(bits * p + 3.5 * Math.sqrt(bits * p * (1 - p)));
}

/** Vectors must be unit length (cosine = dot product). */
export async function meaningPairs(
  names: string[],
  vectors: Float32Array[],
  into: PairMap,
  opts: MeaningOptions = {},
  ctl?: WorkControl,
): Promise<void> {
  const min = opts.minCosine ?? 0.85;
  const n = names.length;
  if (!n) return;
  const dim = vectors[0].length;
  // one contiguous matrix: much faster than an array of small arrays
  const m = new Float32Array(n * dim);
  vectors.forEach((v, i) => m.set(v, i * dim));
  const useLsh = n > (opts.exactUpTo ?? 2000);
  const sig = useLsh ? signatures(m, n, dim) : null;
  const maxHam = hammingBound(min);
  const tail = dim - (dim % 4);
  let lastYield = Date.now();
  for (let i = 0; i < n; i++) {
    if (Date.now() - lastYield > 50) {
      await checkpoint(ctl, "meaning", i, n);
      lastYield = Date.now();
    }
    const a = i * dim;
    const si = i * SIG_WORDS;
    for (let j = i + 1; j < n; j++) {
      if (sig) {
        const sj = j * SIG_WORDS;
        const ham =
          popcount32(sig[si] ^ sig[sj]) +
          popcount32(sig[si + 1] ^ sig[sj + 1]) +
          popcount32(sig[si + 2] ^ sig[sj + 2]) +
          popcount32(sig[si + 3] ^ sig[sj + 3]);
        if (ham > maxHam) continue;
      }
      const b = j * dim;
      let s0 = 0,
        s1 = 0,
        s2 = 0,
        s3 = 0;
      for (let d = 0; d < tail; d += 4) {
        s0 += m[a + d] * m[b + d];
        s1 += m[a + d + 1] * m[b + d + 1];
        s2 += m[a + d + 2] * m[b + d + 2];
        s3 += m[a + d + 3] * m[b + d + 3];
      }
      let dot = s0 + s1 + s2 + s3;
      for (let d = tail; d < dim; d++) dot += m[a + d] * m[b + d];
      if (dot >= min) pair(into, names[i], names[j]).meaning = dot;
    }
  }
  ctl?.onProgress?.("meaning", n, n);
}

/** The `k` nearest tags to one vector. */
export function nearest(
  query: Float32Array,
  names: string[],
  vectors: Float32Array[],
  k: number,
  exclude?: string,
): { name: string; cosine: number }[] {
  const scored: { name: string; cosine: number }[] = [];
  for (let i = 0; i < names.length; i++) {
    if (names[i] === exclude) continue;
    const v = vectors[i];
    let dot = 0;
    for (let d = 0; d < v.length; d++) dot += query[d] * v[d];
    scored.push({ name: names[i], cosine: dot });
  }
  return scored.sort((x, y) => y.cosine - x.cosine).slice(0, k);
}
