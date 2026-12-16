import { pairKey, stripDiacritics, titleCase } from "../logic/text";

/** Synonym match: same name ignoring case, diacritics and spacing (prefix kept). */
const synonymKey = (s: string) =>
  stripDiacritics(s).toLowerCase().replace(/\s+/g, " ").trim();
import type { PairMap, PairSignals } from "./signals";

export interface ScoredPair extends PairSignals {
  /** 0..1, higher = more likely the same meaning. */
  score: number;
  /** Set when one name is a recorded Synonym of the other. */
  synonym?: boolean;
  /** Short reasons for the UI, e.g. "same after normalisation", "meaning 0.91". */
  reasons: string[];
}

export interface SimilarGroup {
  /** Stable for the same set of tags. */
  id: string;
  tags: string[];
  pairs: ScoredPair[];
  /** Best pair score. */
  score: number;
  suggestedLabel: string;
}

export function scorePair(p: PairSignals): ScoredPair {
  const parts: number[] = [];
  const reasons: string[] = [];
  if (p.spelling) {
    const s =
      p.spelling.kind === "same-normalized"
        ? 0.98
        : p.spelling.kind === "same-words"
          ? 0.92
          : 0.9 * p.spelling.similarity;
    parts.push(s);
    reasons.push(
      p.spelling.kind === "same-normalized"
        ? "same after normalisation"
        : p.spelling.kind === "same-words"
          ? "same words, other order"
          : `spelling ${p.spelling.similarity.toFixed(2)}`,
    );
  }
  if (p.meaning !== undefined) {
    parts.push(p.meaning);
    reasons.push(`meaning ${p.meaning.toFixed(2)}`);
  }
  if (p.cooccurrence) {
    const c = p.cooccurrence;
    parts.push(0.5 + 0.4 * Math.max(c.jaccard, c.containment));
    reasons.push(
      `together on ${c.shared} items (${Math.round(100 * c.containment)}% of the rarer)`,
    );
  }
  const best = parts.length ? Math.max(...parts) : 0;
  const score = Math.min(1, best + 0.05 * (parts.length - 1));
  return { ...p, score, reasons };
}

export interface GroupOptions {
  /** Pairs below this score are dropped. Default 0.7. */
  minScore?: number;
  /** Groups stop growing at this size, to stop chains. Default 8. */
  maxGroupSize?: number;
  /** Tags never suggested (Protected Category). */
  excluded?: Set<string>;
  /** Pair keys the user dismissed. */
  dismissed?: Set<string>;
  /** Item counts, for the suggested label. */
  counts?: (tag: string) => number;
  smallWords?: string[];
  knownPrefixes?: string[];
  /** Preferred Label -> former names; reappearing ones become pairs. */
  synonyms?: Record<string, string[]>;
  /** Tags present in the Library (for synonym checks). */
  existing?: Set<string>;
}

/** Add pairs for Synonyms that reappeared (same name up to case and accents). */
export function addSynonymPairs(
  into: PairMap,
  synonyms: Record<string, string[]>,
  existing: Set<string>,
): Set<string> {
  const synonymKeys = new Set<string>();
  const byKey = new Map<string, string[]>();
  for (const name of existing) {
    const k = synonymKey(name);
    (byKey.get(k) ?? byKey.set(k, []).get(k)!).push(name);
  }
  for (const [label, former] of Object.entries(synonyms)) {
    if (!existing.has(label)) continue;
    for (const f of former) {
      for (const name of byKey.get(synonymKey(f)) ?? []) {
        if (name === label) continue;
        const k = pairKey(name, label);
        if (!into.has(k))
          into.set(
            k,
            name < label ? { a: name, b: label } : { a: label, b: name },
          );
        synonymKeys.add(k);
      }
    }
  }
  return synonymKeys;
}

export function suggestLabel(
  tags: string[],
  counts: (t: string) => number = () => 0,
  smallWords?: string[],
  knownPrefixes?: string[],
): string {
  const best = [...tags].sort(
    (x, y) =>
      counts(y) - counts(x) || x.length - y.length || x.localeCompare(y),
  )[0];
  return titleCase(best, smallWords, knownPrefixes);
}

export function groupPairs(
  pairs: PairMap,
  synonymKeys: Set<string>,
  opts: GroupOptions = {},
): SimilarGroup[] {
  const minScore = opts.minScore ?? 0.7;
  const maxSize = opts.maxGroupSize ?? 8;
  const excluded = opts.excluded ?? new Set<string>();
  const dismissed = opts.dismissed ?? new Set<string>();

  const scored: ScoredPair[] = [];
  for (const [k, p] of pairs) {
    if (excluded.has(p.a) || excluded.has(p.b) || dismissed.has(k)) continue;
    let s = scorePair(p);
    if (synonymKeys.has(k))
      s = {
        ...s,
        score: 1,
        synonym: true,
        reasons: ["former name (Synonym)", ...s.reasons],
      };
    if (s.score >= minScore) scored.push(s);
  }
  scored.sort((x, y) => y.score - x.score);

  // union-find with a size cap
  const parent = new Map<string, string>();
  const size = new Map<string, number>();
  const find = (x: string): string => {
    let r = x;
    while (parent.get(r) !== r) r = parent.get(r)!;
    while (parent.get(x) !== r) {
      const n = parent.get(x)!;
      parent.set(x, r);
      x = n;
    }
    return r;
  };
  const add = (x: string) => {
    if (!parent.has(x)) {
      parent.set(x, x);
      size.set(x, 1);
    }
  };
  const kept: ScoredPair[] = [];
  for (const p of scored) {
    add(p.a);
    add(p.b);
    const ra = find(p.a);
    const rb = find(p.b);
    if (ra === rb) {
      kept.push(p);
      continue;
    }
    if (size.get(ra)! + size.get(rb)! > maxSize) continue;
    parent.set(rb, ra);
    size.set(ra, size.get(ra)! + size.get(rb)!);
    kept.push(p);
  }
  const groups = new Map<string, SimilarGroup>();
  for (const p of kept) {
    const r = find(p.a);
    let g = groups.get(r);
    if (!g)
      groups.set(
        r,
        (g = { id: "", tags: [], pairs: [], score: 0, suggestedLabel: "" }),
      );
    g.pairs.push(p);
    g.score = Math.max(g.score, p.score);
    for (const t of [p.a, p.b]) if (!g.tags.includes(t)) g.tags.push(t);
  }
  const counts = opts.counts ?? (() => 0);
  return [...groups.values()]
    .map((g) => {
      g.tags.sort((x, y) => counts(y) - counts(x) || x.localeCompare(y));
      g.id = [...g.tags].sort().join("\u0001");
      g.suggestedLabel = suggestLabel(
        g.tags,
        counts,
        opts.smallWords,
        opts.knownPrefixes,
      );
      return g;
    })
    .sort((x, y) => y.score - x.score || y.tags.length - x.tags.length);
}
