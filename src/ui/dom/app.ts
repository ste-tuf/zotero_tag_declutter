/**
 * The Tag Declutter window (ADR 0004): one tag browser (A), whose table
 * area turns into Edit category… (B), and the review queue (C) in place of
 * the browser. Every screen shares the bottom bar: last change, Undo, Full
 * history.
 */
import { UndoConflictError, type ChangePreview } from "../../backend/service";
import type { Host } from "../host";
import { BrowserModel, fmt } from "../model/browserModel";
import {
  ReviewQueue,
  findOptions,
  similarCounts,
  type CategoryChoice,
  type SignalChoice,
} from "../model/reviewQueue";
import { BrowserScreen } from "./browser";
import { CategoryEditor } from "./categoryEditor";
import { makeH, replaceChildren, type H } from "./h";
import { Overlay } from "./overlay";
import { QueueScreen } from "./queue";

export type Screen = "browser" | "queue";

export class App {
  readonly doc: Document;
  readonly h: H;
  readonly model: BrowserModel;
  readonly queue: ReviewQueue;
  readonly overlay: Overlay;
  signal: SignalChoice = "all";
  queueCategory: CategoryChoice = { kind: "all" };

  readonly root: HTMLElement;
  private main: HTMLElement;
  private bottom: HTMLElement;
  private bottomRight: HTMLElement;
  screen: Screen = "browser";
  readonly browser: BrowserScreen;
  private queueScreen: QueueScreen | null = null;
  private off: (() => void) | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly host: Host,
    container: HTMLElement,
  ) {
    this.doc = container.ownerDocument!;
    this.h = makeH(this.doc);
    const svc = host.service;
    this.model = new BrowserModel(svc);
    this.queue = new ReviewQueue(svc);
    const h = this.h;
    this.main = h("div", { class: "td-main" });
    this.bottomRight = h("div", { class: "td-bottom-right" });
    this.bottom = h("div", { class: "td-bottombar" });
    this.root = h("div", { class: "td-app" }, this.main, this.bottom);
    container.appendChild(this.root);
    this.overlay = new Overlay(this.doc, this.root);
    this.browser = new BrowserScreen(this);
    this.main.appendChild(this.browser.element);
    this.off = svc.onChange(() => this.scheduleRefresh());
    this.doc.addEventListener("keydown", (e) => this.onKey(e as KeyboardEvent));
    this.renderBottom();
    this.browser.refresh();
    if (host.startupError) {
      void this.overlay.alert(
        "Your Tag Declutter settings could not be read",
        `Default settings were loaded and the old file was kept aside. ${host.startupError}`,
      );
    }
    void this.findSimilar();
  }

  dispose(): void {
    this.off?.();
    this.off = null;
    this.queue.cancel();
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    this.browser.destroy();
  }

  get svc() {
    return this.host.service;
  }

  // -------------------------------------------------------------------------
  // Screens and refresh
  // -------------------------------------------------------------------------

  showScreen(screen: Screen): void {
    if (screen === this.screen) return;
    this.screen = screen;
    if (screen === "queue") {
      this.queueScreen ??= new QueueScreen(this);
      this.main.replaceChildren(this.queueScreen.element);
      this.queueScreen.render();
      this.queueScreen.focus();
    } else {
      this.main.replaceChildren(this.browser.element);
      this.browser.refresh();
    }
    this.renderBottom();
  }

  editCategory(categoryId: string | null): void {
    this.showScreen("browser");
    this.browser.openEditor(new CategoryEditor(this, categoryId));
  }

  /** Coalesce change events (a merge fires library, data and history). */
  private scheduleRefresh(): void {
    if (this.refreshTimer) return;
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null;
      this.refresh();
    }, 30);
  }

  refresh(): void {
    this.model.invalidate();
    if (this.screen === "browser") this.browser.refresh();
    else this.queueScreen?.render();
    this.renderBottom();
  }

  private onKey(e: KeyboardEvent): void {
    if (this.overlay.open) return;
    if (this.screen === "queue") this.queueScreen?.onKey(e);
    else this.browser.onKey(e);
  }

  // -------------------------------------------------------------------------
  // Similar Tags, run in the background for the queue and the table column
  // -------------------------------------------------------------------------

  async findSimilar(): Promise<void> {
    const run = this.queue.run(
      findOptions(this.signal, this.queueCategory),
      () => this.onQueueProgress(),
    );
    this.onQueueProgress();
    await run;
    this.updateSimilarCounts();
    this.onQueueProgress();
  }

  updateSimilarCounts(): void {
    this.model.setSimilarCounts(
      similarCounts(
        this.queue.items.filter((i) => !i.decision).map((i) => i.group),
      ),
    );
    if (this.screen === "browser") this.browser.refresh();
  }

  private progressTimer: ReturnType<typeof setTimeout> | null = null;
  private onQueueProgress(): void {
    if (this.progressTimer) return;
    this.progressTimer = setTimeout(() => {
      this.progressTimer = null;
      if (this.screen === "queue") this.queueScreen?.render();
      else this.browser.renderToolbar();
    }, 50);
  }

  // -------------------------------------------------------------------------
  // Bottom bar and History
  // -------------------------------------------------------------------------

  setBottomRight(...children: (Node | string)[]): void {
    replaceChildren(this.doc, this.bottomRight, ...children);
  }

  renderBottom(): void {
    const h = this.h;
    const last = this.svc.getHistory()[0];
    const canUndo = last && last.kind !== "undo" && !last.undoneAt;
    replaceChildren(
      this.doc,
      this.bottom,
      h("span", null, this.host.libraryName),
      h(
        "span",
        { class: "td-last-change" },
        last
          ? `Last change: ${last.undoneAt ? "(undone) " : ""}${last.summary}`
          : "No changes yet",
        canUndo ? " · " : "",
        canUndo
          ? h(
              "a",
              {
                href: "#",
                class: "td-link",
                onclick: (e: Event) => (
                  e.preventDefault(),
                  void this.undo(last.id)
                ),
              },
              "Undo",
            )
          : null,
        " · ",
        h(
          "a",
          {
            href: "#",
            class: "td-link",
            onclick: (e: Event) => (
              e.preventDefault(),
              void this.showHistory()
            ),
          },
          "Full history",
        ),
      ),
      h("span", { class: "td-grow" }),
      this.bottomRight,
    );
  }

  async showHistory(): Promise<void> {
    const h = this.h;
    await this.overlay.panel("History", (close) => {
      const entries = this.svc.getHistory();
      if (!entries.length)
        return h(
          "div",
          { class: "td-empty" },
          "No changes yet. Every change to your tags will be listed here.",
        );
      return h(
        "table",
        { class: "td-history" },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            h("th", null, "When"),
            h("th", null, "Change"),
            h("th", { class: "td-end" }, "Items"),
            h("th", null, ""),
          ),
        ),
        h(
          "tbody",
          null,
          entries.map((e) =>
            h(
              "tr",
              { class: e.undoneAt ? "td-undone" : "" },
              h("td", { class: "td-nowrap" }, new Date(e.at).toLocaleString()),
              h(
                "td",
                null,
                e.summary,
                e.undoneAt
                  ? h("span", { class: "td-muted" }, " · undone")
                  : null,
              ),
              h("td", { class: "td-end" }, fmt(e.itemCount)),
              h(
                "td",
                null,
                e.kind !== "undo" && !e.undoneAt
                  ? h(
                      "button",
                      {
                        class: "td-btn td-small",
                        onclick: () => (close(), void this.undo(e.id)),
                      },
                      "Undo",
                    )
                  : null,
              ),
            ),
          ),
        ),
      );
    });
  }

  // -------------------------------------------------------------------------
  // Changes (each previewed and confirmed; all recorded in History)
  // -------------------------------------------------------------------------

  /** Run a change; show its error instead of throwing. */
  async run<T>(what: string, fn: () => Promise<T>): Promise<T | undefined> {
    try {
      return await fn();
    } catch (e) {
      await this.overlay.alert(`Could not ${what}`, (e as Error).message);
      return undefined;
    }
  }

  async undo(id: string): Promise<void> {
    const entry = this.svc.getHistory().find((e) => e.id === id);
    if (!entry) return;
    const pre = await this.svc.previewUndo(id);
    const h = this.h;
    const changedSince =
      pre.conflicts.length > 0 || pre.laterEntries.length > 0;
    const ok = await this.overlay.confirm({
      title: `Undo “${entry.summary}”?`,
      body: changedSince
        ? h(
            "div",
            { class: "td-warning-box" },
            h("b", null, "These tags changed since. "),
            `${pre.conflicts.length} item${pre.conflicts.length === 1 ? "" : "s"} no longer match`,
            pre.laterEntries.length
              ? `, and ${pre.laterEntries.length} later change${pre.laterEntries.length === 1 ? "" : "s"} touched the same tags (${pre.laterEntries.map((e) => e.summary).join("; ")})`
              : "",
            ". Undo anyway restores what this change removed and removes what it added, where it still can.",
          )
        : `${fmt(pre.itemCount)} items will change back. An undo cannot itself be undone.`,
      okLabel: changedSince ? "Undo anyway" : "Undo",
      danger: changedSince,
    });
    if (!ok) return;
    await this.run("undo", async () => {
      try {
        await this.svc.undo(id, { force: changedSince });
      } catch (e) {
        if (e instanceof UndoConflictError)
          await this.svc.undo(id, { force: true });
        else throw e;
      }
      this.overlay.toast(`Undone: ${entry.summary}`);
    });
  }

  private pairList(pairs: [string, string][], max = 8): HTMLElement {
    const h = this.h;
    return h(
      "ul",
      { class: "td-pairs" },
      pairs
        .slice(0, max)
        .map(([o, n]) =>
          h("li", null, o, h("span", { class: "td-muted" }, " → "), n),
        ),
      pairs.length > max
        ? h("li", { class: "td-muted" }, `… and ${pairs.length - max} more`)
        : null,
    );
  }

  async renameTag(name: string): Promise<void> {
    const next = await this.overlay.prompt({
      title: `Rename “${name}”`,
      label: "New name",
      value: name,
      okLabel: "Rename",
      validate: (v) =>
        !v.trim() ? "Enter a name" : v.trim() === name ? "Same name" : null,
      preview: (v) => this.svc.previewRename(name, v.trim()),
    });
    if (next === null) return;
    await this.run("rename", () => this.svc.rename(name, next.trim()));
  }

  async applyRenames(
    title: string,
    pairs: [string, string][],
    preview: ChangePreview,
  ): Promise<boolean> {
    if (!pairs.length) return false;
    const ok = await this.overlay.confirm({
      title,
      body: this.pairList(pairs),
      preview,
      okLabel: "Rename",
    });
    if (!ok) return false;
    return !!(await this.run("rename", () => this.svc.renameMany(pairs)));
  }

  async deleteTags(tags: string[]): Promise<void> {
    if (!tags.length) return;
    const ok = await this.overlay.confirm({
      title:
        tags.length === 1
          ? `Delete “${tags[0]}”?`
          : `Delete ${fmt(tags.length)} tags?`,
      body:
        tags.length > 1
          ? this.h(
              "div",
              { class: "td-muted" },
              tags.slice(0, 8).join(", "),
              tags.length > 8 ? "…" : "",
            )
          : null,
      preview: this.svc.previewDelete(tags),
      okLabel: "Delete",
      danger: true,
    });
    if (!ok) return;
    await this.run("delete", () => this.svc.deleteTags(tags));
  }

  async merge(tags: string[], label: string): Promise<boolean> {
    const preview = this.svc.previewMerge(tags, label);
    const ok = await this.overlay.confirm({
      title: `Merge ${tags.length} tags into “${label}”?`,
      body: this.h(
        "div",
        { class: "td-muted" },
        `${tags.filter((t) => t !== label).join(", ")} will be recorded as Synonyms of “${label}”.`,
      ),
      preview,
      okLabel: "Merge",
    });
    if (!ok) return false;
    return !!(await this.run("merge", () => this.svc.merge(tags, label)));
  }

  /** "Merge into…": pick or type the tag to keep. */
  async mergeInto(tags: string[]): Promise<void> {
    const label = await this.overlay.prompt({
      title: `Merge ${tags.length} tag${tags.length === 1 ? "" : "s"} into…`,
      label: "Keep as",
      value: tags.length > 1 ? this.svc.suggestPreferredLabel(tags) : "",
      suggestions: this.svc
        .getTags({ text: tags[0].slice(0, 3) })
        .map((v) => v.name)
        .slice(0, 50),
      validate: (v) => (!v.trim() ? "Enter the tag to keep" : null),
      preview: (v) => this.svc.previewMerge(tags, v.trim()),
      okLabel: "Merge",
    });
    if (label === null) return;
    await this.run("merge", () => this.svc.merge(tags, label.trim()));
  }
}
