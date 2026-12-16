/**
 * The Similar Tags review queue (screen C, ADR 0004): one group at a time,
 * merge, keep separate or skip. Pure: it calls the service only.
 */
import type { TagView } from "../../backend/model/types";
import type {
  ChangePreview,
  FindSimilarOptions,
  TagDeclutterService,
} from "../../backend/service";
import type { WorkControl } from "../../backend/similarity/signals";
import type {
  ScoredPair,
  SimilarGroup,
} from "../../backend/similarity/suggest";

export type Decision = "merged" | "kept" | "skipped";

/** Which signals the "Signal" menu turns on. */
export type SignalChoice = "all" | "spelling" | "meaning" | "cooccurrence";

/**
 * "Category" menu: all but Protected (the default, since protected tags are
 * never offered anyway), one category, or tags in no category.
 */
export type CategoryChoice =
  { kind: "all" } | { kind: "one"; id: string | null };

export type LabelChoice = "suggested" | "mostUsed" | "other";

/** A pair at or above this score ticks its tags for merging by default. */
export const STRONG_SCORE = 0.9;

export interface QueueItem {
  group: SimilarGroup;
  decision?: Decision;
}

export function findOptions(
  signal: SignalChoice,
  category: CategoryChoice,
): FindSimilarOptions {
  const signals =
    signal === "all"
      ? { spelling: true, meaning: true, cooccurrence: true }
      : {
          spelling: signal === "spelling",
          meaning: signal === "meaning",
          cooccurrence: signal === "cooccurrence",
        };
  return {
    signals,
    ...(category.kind === "one" ? { categoryIds: [category.id] } : {}),
  };
}

/** For the Similar tags column: other tags in the same group. */
export function similarCounts(groups: SimilarGroup[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const g of groups)
    for (const t of g.tags)
      out.set(t, Math.max(out.get(t) ?? 0, g.tags.length - 1));
  return out;
}

/** Short text for one tag's best match in a group: "Spelling 0.99 · 3 shared items". */
export function matchText(group: SimilarGroup, tag: string): string {
  const pairs = group.pairs.filter((p) => p.a === tag || p.b === tag);
  if (!pairs.length) return "";
  const best = pairs.reduce((a, b) => (b.score > a.score ? b : a));
  return pairText(best);
}

export function pairText(p: ScoredPair): string {
  const parts: string[] = [];
  if (p.synonym) parts.push("Recorded synonym");
  if (p.spelling) parts.push(`Spelling ${p.spelling.similarity.toFixed(2)}`);
  if (p.meaning !== undefined) parts.push(`Meaning ${p.meaning.toFixed(2)}`);
  if (p.cooccurrence) {
    const n = p.cooccurrence.shared;
    parts.push(n ? `${n} shared item${n === 1 ? "" : "s"}` : "never together");
  }
  if (!parts.length) parts.push(`Score ${p.score.toFixed(2)}`);
  return parts.join(" · ");
}

export class ReviewQueue {
  items: QueueItem[] = [];
  pos = 0;
  status: "idle" | "running" | "done" | "error" = "idle";
  error: string | null = null;
  progress: { phase: string; done: number; total: number } | null = null;

  /** Tags ticked for merging in the current group. */
  checked = new Set<string>();
  labelChoice: LabelChoice = "suggested";
  otherLabel = "";

  /** The run in progress; set `aborted` to cancel it. */
  private abort: { aborted: boolean } | null = null;

  constructor(private svc: TagDeclutterService) {}

  get current(): QueueItem | undefined {
    return this.items[this.pos];
  }

  counts(): Record<Decision, number> {
    const c = { merged: 0, kept: 0, skipped: 0 };
    for (const it of this.items) if (it.decision) c[it.decision]++;
    return c;
  }

  /** Find Similar Tags again. Cancels a run in progress. */
  async run(
    opts: FindSimilarOptions,
    onProgress?: (phase: string, done: number, total: number) => void,
  ): Promise<void> {
    this.cancel();
    const ac = { aborted: false };
    this.abort = ac;
    this.status = "running";
    this.error = null;
    this.progress = null;
    try {
      const ctl: WorkControl = {
        signal: ac,
        onProgress: (phase, done, total) => {
          this.progress = { phase, done, total };
          onProgress?.(phase, done, total);
        },
      };
      const groups = await this.svc.findSimilar(opts, ctl);
      if (ac.aborted) return;
      this.items = groups.map((group) => ({ group }));
      this.pos = 0;
      this.status = "done";
      this.resetChoices();
    } catch (e) {
      if (ac.aborted) return;
      this.status = "error";
      this.error = (e as Error).message;
    } finally {
      if (this.abort === ac) this.abort = null;
      this.progress = null;
    }
  }

  cancel(): void {
    if (this.abort) {
      this.abort.aborted = true;
      this.abort = null;
      if (this.status === "running") this.status = "idle";
    }
  }

  get running(): boolean {
    return this.status === "running";
  }

  goTo(i: number): void {
    if (i < 0 || i >= this.items.length) return;
    this.pos = i;
    this.resetChoices();
  }

  /** Default ticks: tags in a strong pair; every tag if that leaves fewer than two. */
  private resetChoices(): void {
    this.labelChoice = "suggested";
    this.otherLabel = "";
    const g = this.current?.group;
    this.checked = new Set();
    if (!g) return;
    for (const p of g.pairs)
      if (p.score >= STRONG_SCORE) {
        this.checked.add(p.a);
        this.checked.add(p.b);
      }
    if (this.checked.size < 2) this.checked = new Set(g.tags);
  }

  toggle(tag: string): void {
    if (!this.checked.delete(tag)) this.checked.add(tag);
  }

  views(): (TagView | undefined)[] {
    return (this.current?.group.tags ?? []).map((t) => this.svc.getTag(t));
  }

  /** The two offered labels: Title Case, and the most used spelling. */
  labelOptions(): { suggested: string; mostUsed: string } {
    const tags = this.checkedTags();
    const g = this.current?.group;
    const suggested = tags.length
      ? this.svc.suggestPreferredLabel(tags)
      : (g?.suggestedLabel ?? "");
    const mostUsed = tags
      .map((t) => [t, this.svc.getTag(t)?.itemCount ?? 0] as const)
      .reduce<readonly [string, number]>(
        (a, b) => (b[1] > a[1] ? b : a),
        ["", -1],
      )[0];
    return { suggested, mostUsed };
  }

  label(): string {
    const o = this.labelOptions();
    if (this.labelChoice === "other") return this.otherLabel.trim();
    return this.labelChoice === "mostUsed" ? o.mostUsed : o.suggested;
  }

  checkedTags(): string[] {
    return (this.current?.group.tags ?? []).filter((t) => this.checked.has(t));
  }

  preview(): ChangePreview {
    const tags = this.checkedTags();
    const label = this.label();
    const blocked: ChangePreview["blocked"] = [];
    if (tags.length < 2 && !(tags.length === 1 && label && label !== tags[0]))
      blocked.push({ tag: "", reason: "tick at least two tags to merge" });
    if (!label) blocked.push({ tag: "", reason: "the label is empty" });
    if (blocked.length) return { itemCount: 0, blocked, warnings: [] };
    return this.svc.previewMerge(tags, label);
  }

  async merge(): Promise<void> {
    const item = this.current;
    if (!item) return;
    const tags = this.checkedTags();
    const label = this.label();
    await this.svc.merge(tags, label);
    item.decision = "merged";
    this.renameInLaterGroups(tags, label);
    this.next();
  }

  /** "Not the same": the backend will not offer these pairs again. */
  async keepSeparate(): Promise<void> {
    const item = this.current;
    if (!item) return;
    await this.svc.dismissGroup(item.group.tags);
    item.decision = "kept";
    this.next();
  }

  skip(): void {
    const item = this.current;
    if (!item) return;
    item.decision = "skipped";
    this.next();
  }

  /** Next undecided group after the current one, or past the end. */
  private next(): void {
    let i = this.pos + 1;
    while (i < this.items.length && this.items[i].decision) i++;
    this.pos = i;
    this.resetChoices();
  }

  get finished(): boolean {
    return this.status === "done" && this.pos >= this.items.length;
  }

  /**
   * After a merge, the merged tags are one tag in groups still to come:
   * rename them there and drop groups left with fewer than two tags.
   */
  private renameInLaterGroups(sources: string[], label: string): void {
    const gone = new Set(sources.filter((s) => s !== label));
    for (let i = this.pos + 1; i < this.items.length; i++) {
      const it = this.items[i];
      if (it.decision || !it.group.tags.some((t) => gone.has(t))) continue;
      const tags = [
        ...new Set(it.group.tags.map((t) => (gone.has(t) ? label : t))),
      ];
      const pairs = it.group.pairs
        .map((p) => ({
          ...p,
          a: gone.has(p.a) ? label : p.a,
          b: gone.has(p.b) ? label : p.b,
        }))
        .filter((p) => p.a !== p.b);
      it.group = { ...it.group, tags, pairs };
    }
    this.items = this.items.filter(
      (it, i) => i <= this.pos || it.decision || it.group.tags.length >= 2,
    );
  }

  /** Tags of a group that no longer exist (changed outside the queue). */
  staleTags(): string[] {
    return (this.current?.group.tags ?? []).filter((t) => !this.svc.getTag(t));
  }
}
