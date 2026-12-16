/** String helpers shared by rules, Similar Tags and Preferred Labels. */

export const DEFAULT_CONNECTING_WORDS = [
  // English
  "of",
  "and",
  "in",
  "the",
  "for",
  "with",
  "to",
  "on",
  "by",
  "from",
  "as",
  "at",
  "or",
  "versus",
  "vs",
  // French
  "de",
  "des",
  "du",
  "la",
  "le",
  "les",
  "et",
  "en",
  "pour",
  "avec",
  "sur",
  "dans",
  "par",
  "au",
  "aux",
];

export const DEFAULT_SMALL_WORDS = [
  "a",
  "an",
  "and",
  "as",
  "at",
  "but",
  "by",
  "for",
  "from",
  "in",
  "nor",
  "of",
  "on",
  "or",
  "the",
  "to",
  "vs",
  "versus",
  "with",
  "de",
  "des",
  "du",
  "la",
  "le",
  "les",
  "et",
  "en",
  "pour",
  "avec",
  "sur",
  "dans",
  "par",
  "au",
  "aux",
  "d",
  "l",
];

/** Leading characters treated as a Category Prefix when comparing names. */
const PREFIX_CHARS = /^[#@_!~+*&%$^=]+/u;

/** Remove diacritics, keeping base letters (é -> e). */
export function stripDiacritics(s: string): string {
  return s.normalize("NFKD").replace(/\p{M}+/gu, "");
}

/** Split into word tokens (letters and digits), lower case, no diacritics. */
export function tokens(s: string): string[] {
  return stripDiacritics(s)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Crude singular for comparison only: "infections" -> "infection". */
export function singular(token: string): string {
  if (token.length > 4 && token.endsWith("ies"))
    return token.slice(0, -3) + "y";
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return token;
}

/**
 * Comparison key: no prefix, no case, no diacritics, no punctuation,
 * singular tokens. `#HIV-infections` and `HIV infection` share a key.
 */
export function normalizeKey(tag: string): string {
  return tokens(tag.replace(PREFIX_CHARS, "")).map(singular).join(" ");
}

/** Same as `normalizeKey` but word order ignored ("Infections, HIV"). */
export function sortedTokenKey(tag: string): string {
  return tokens(tag.replace(PREFIX_CHARS, "")).map(singular).sort().join(" ");
}

/** Text given to the embedding model: prefix and separators made readable. */
export function textForEmbedding(tag: string): string {
  return tag
    .replace(PREFIX_CHARS, "")
    .replace(/[/_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Split a leading Category Prefix (e.g. `#`, `@Proj/`) from the rest. */
export function splitPrefix(
  tag: string,
  knownPrefixes: string[] = [],
): { prefix: string; rest: string } {
  const sorted = [...knownPrefixes]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const p of sorted) {
    if (tag.startsWith(p)) return { prefix: p, rest: tag.slice(p.length) };
  }
  const m = PREFIX_CHARS.exec(tag);
  return m
    ? { prefix: m[0], rest: tag.slice(m[0].length) }
    : { prefix: "", rest: tag };
}

function hasInnerCapital(word: string): boolean {
  // HIV, PrEP, mRNA, iPhone: leave as written
  return /\p{Lu}/u.test(word.slice(1)) || /^\p{Ll}+\p{Lu}/u.test(word);
}

/**
 * Title Case for Preferred Labels. Keeps a Category Prefix, keeps acronyms
 * and mixed-case words, lowers small words except at the start of a segment
 * (segments are separated by `/`).
 */
export function titleCase(
  tag: string,
  smallWords: string[] = DEFAULT_SMALL_WORDS,
  knownPrefixes: string[] = [],
): string {
  const small = new Set(smallWords.map((w) => w.toLowerCase()));
  const { prefix, rest } = splitPrefix(tag, knownPrefixes);
  const segments = rest.split("/").map((segment) => {
    let first = true;
    return segment.replace(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu, (word) => {
      const isFirst = first;
      first = false;
      if (hasInnerCapital(word)) return word;
      const lower = word.toLowerCase();
      if (!isFirst && small.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    });
  });
  return prefix + segments.join("/");
}

/** Optimal string alignment distance (Damerau-Levenshtein, adjacent swaps). */
export function editDistance(a: string, b: string, max = Infinity): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  if (la === 0) return lb;
  if (lb === 0) return la;
  let prev2 = new Array<number>(lb + 1).fill(0);
  let prev = Array.from({ length: lb + 1 }, (_, j) => j);
  let cur = new Array<number>(lb + 1).fill(0);
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (
        i > 1 &&
        j > 1 &&
        a.charCodeAt(i - 1) === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        v = Math.min(v, prev2[j - 2] + 1);
      }
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    [prev2, prev, cur] = [prev, cur, prev2];
  }
  return prev[lb];
}

/** 1 - distance / longer length, in [0, 1]. */
export function editSimilarity(a: string, b: string): number {
  const len = Math.max(a.length, b.length);
  if (len === 0) return 1;
  return 1 - editDistance(a, b) / len;
}

/** Character trigrams of ` key ` (padded), as a Set. */
export function trigrams(key: string): Set<string> {
  const s = ` ${key} `;
  const out = new Set<string>();
  for (let i = 0; i + 3 <= s.length; i++) out.add(s.slice(i, i + 3));
  return out;
}

/** Order-independent key for a pair of tag names. */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
