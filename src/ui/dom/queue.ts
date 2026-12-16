/**
 * Screen C, the review queue (ADR 0004): one group of Similar Tags at a
 * time, in place of the browser. Merge (M), keep separate (K), skip (S).
 */
import type { EmbeddingConfig } from "../../backend/zotero/createBackend";
import { fmt } from "../model/browserModel";
import { DEFAULT_MODEL, modelDownload } from "../model/modelDownload";
import {
  matchText,
  type CategoryChoice,
  type SignalChoice,
} from "../model/reviewQueue";
import type { App } from "./app";
import { icon, inTextField, replaceChildren } from "./h";

const SIGNALS: { value: SignalChoice; label: string }[] = [
  { value: "all", label: "All signals" },
  { value: "spelling", label: "Spelling" },
  { value: "meaning", label: "Meaning" },
  { value: "cooccurrence", label: "Used together" },
];

export class QueueScreen {
  readonly element: HTMLElement;
  private header: HTMLElement;
  private body: HTMLElement;
  private side: HTMLElement;
  private busy = false;

  constructor(private app: App) {
    const h = app.h;
    this.header = h("div", { class: "td-queue-header" });
    this.body = h("div", { class: "td-queue-body" });
    this.side = h("div", { class: "td-queue-side", "aria-label": "Up next" });
    this.element = h(
      "div",
      { class: "td-queue" },
      this.header,
      h("div", { class: "td-queue-panes" }, this.body, this.side),
    );
  }

  focus(): void {
    (
      this.body.querySelector("button.td-primary") as HTMLElement | null
    )?.focus();
  }

  render(): void {
    this.renderHeader();
    this.renderBody();
    this.renderSide();
    this.app.setBottomRight("");
  }

  private renderHeader(): void {
    const h = this.app.h;
    const app = this.app;
    const q = app.queue;
    const total = q.items.length;
    const c = q.counts();
    const pos = Math.min(q.pos + 1, total);
    const cats = app.svc.getCategories();
    const catValue =
      app.queueCategory.kind === "all"
        ? "__all"
        : app.queueCategory.id === null
          ? "__none"
          : app.queueCategory.id;
    const signal = h(
      "select",
      {
        class: "td-select",
        value: app.signal,
        onchange: () => {
          app.signal = signal.value as SignalChoice;
          void app.findSimilar();
        },
      },
      SIGNALS.map((s) =>
        h(
          "option",
          { value: s.value, selected: app.signal === s.value },
          s.label,
        ),
      ),
    );
    const cat = h(
      "select",
      {
        class: "td-select",
        value: catValue,
        onchange: () => {
          const v = cat.value;
          app.queueCategory = (
            v === "__all"
              ? { kind: "all" }
              : { kind: "one", id: v === "__none" ? null : v }
          ) as CategoryChoice;
          void app.findSimilar();
        },
      },
      h(
        "option",
        { value: "__all", selected: catValue === "__all" },
        `All but ${
          cats
            .filter((x) => x.protected)
            .map((x) => x.name)
            .join(", ") || "protected"
        }`,
      ),
      cats
        .filter((x) => !x.protected)
        .map((x) =>
          h("option", { value: x.id, selected: catValue === x.id }, x.name),
        ),
      h(
        "option",
        { value: "__none", selected: catValue === "__none" },
        "No category",
      ),
    );
    const status = app.svc.getEmbeddingStatus();
    replaceChildren(
      app.doc,
      this.header,
      h(
        "button",
        { class: "td-btn td-back", onclick: () => app.showScreen("browser") },
        icon(app.doc, "back", 16),
        "Tag browser",
      ),
      h("div", { class: "td-vsep" }),
      total
        ? h("div", { class: "td-strong" }, `Group ${fmt(pos)} of ${fmt(total)}`)
        : null,
      total
        ? h(
            "div",
            {
              class: "td-progress",
              role: "progressbar",
              "aria-valuemin": "0",
              "aria-valuemax": String(total),
              "aria-valuenow": String(c.merged + c.kept + c.skipped),
            },
            h("div", {
              class: "td-progress-bar",
              style: `width:${((c.merged + c.kept + c.skipped) / total) * 100}%`,
            }),
          )
        : null,
      total
        ? h(
            "div",
            { class: "td-muted" },
            `${c.merged} merged · ${c.kept} kept separate · ${c.skipped} skipped`,
          )
        : null,
      h("div", { class: "td-grow" }),
      h("label", { class: "td-inline-field" }, "Signal", signal),
      h("label", { class: "td-inline-field" }, "Category", cat),
      app.host.embedding
        ? h(
            "button",
            {
              class: "td-btn",
              title: status.available
                ? `Meaning model: ${status.modelId}`
                : "No model for meaning: set one up",
              onclick: () => void this.modelSettings(),
            },
            status.available ? "Model ✓" : "Model…",
          )
        : null,
    );
  }

  private renderBody(): void {
    const h = this.app.h;
    const app = this.app;
    const q = app.queue;
    const doc = app.doc;
    const status = app.svc.getEmbeddingStatus();
    const meaningNote =
      !status.available && (app.signal === "all" || app.signal === "meaning")
        ? h(
            "div",
            { class: "td-hint" },
            app.signal === "meaning"
              ? "No model is set up, so nothing can be compared by meaning."
              : "Meaning is skipped: no model is set up.",
            app.host.embedding ? " Use Model… to set one up." : "",
          )
        : null;

    if (q.running) {
      const p = q.progress;
      replaceChildren(
        doc,
        this.body,
        h(
          "div",
          { class: "td-center-msg" },
          h("div", { class: "td-h2" }, "Finding Similar Tags…"),
          p
            ? h(
                "div",
                { class: "td-muted" },
                `${p.phase}: ${fmt(p.done)} of ${fmt(p.total)}`,
              )
            : null,
          p && p.total
            ? h(
                "div",
                { class: "td-progress td-wide" },
                h("div", {
                  class: "td-progress-bar",
                  style: `width:${(p.done / p.total) * 100}%`,
                }),
              )
            : null,
          h(
            "button",
            { class: "td-btn", onclick: () => (q.cancel(), this.render()) },
            "Cancel",
          ),
        ),
      );
      return;
    }
    if (q.status === "error") {
      replaceChildren(
        doc,
        this.body,
        h(
          "div",
          { class: "td-center-msg" },
          h("div", { class: "td-h2" }, "Could not find Similar Tags"),
          h("div", { class: "td-error-text" }, q.error ?? ""),
          h(
            "button",
            {
              class: "td-btn td-primary",
              onclick: () => void app.findSimilar(),
            },
            "Try again",
          ),
        ),
      );
      return;
    }
    if (q.status === "idle") {
      replaceChildren(
        doc,
        this.body,
        h(
          "div",
          { class: "td-center-msg" },
          h(
            "button",
            {
              class: "td-btn td-primary",
              onclick: () => void app.findSimilar(),
            },
            "Find Similar Tags",
          ),
        ),
      );
      return;
    }
    if (!q.items.length || q.finished) {
      const c = q.counts();
      replaceChildren(
        doc,
        this.body,
        h(
          "div",
          { class: "td-center-msg" },
          h(
            "div",
            { class: "td-h2" },
            q.items.length
              ? `All ${fmt(q.items.length)} groups reviewed`
              : "No Similar Tags found",
          ),
          q.items.length
            ? h(
                "div",
                { class: "td-muted" },
                `${c.merged} merged · ${c.kept} kept separate · ${c.skipped} skipped`,
              )
            : h(
                "div",
                { class: "td-muted" },
                "Try another signal or category.",
              ),
          meaningNote,
          h(
            "div",
            { class: "td-row-flex" },
            c.skipped
              ? h(
                  "button",
                  {
                    class: "td-btn",
                    onclick: () => (
                      q.goTo(
                        q.items.findIndex((i) => i.decision === "skipped"),
                      ),
                      this.render()
                    ),
                  },
                  "Back to skipped groups",
                )
              : null,
            h(
              "button",
              { class: "td-btn", onclick: () => void app.findSimilar() },
              "Search again",
            ),
            h(
              "button",
              {
                class: "td-btn td-primary",
                onclick: () => app.showScreen("browser"),
              },
              "Tag browser",
            ),
          ),
        ),
      );
      return;
    }

    const item = q.current!;
    const g = item.group;
    const views = q.views();
    const stale = q.staleTags();
    const counts = views.map((v) => v?.itemCount ?? 0);
    const scores = g.pairs.map((p) => p.score);
    const cats = app.svc.getCategories();
    const opts = q.labelOptions();
    const labelRadio = (
      choice: "suggested" | "mostUsed",
      text: string,
      note: string,
    ) =>
      h(
        "label",
        { class: "td-check" },
        h("input", {
          type: "radio",
          name: "td-label",
          checked: q.labelChoice === choice,
          onchange: () => ((q.labelChoice = choice), this.renderBody()),
        }),
        text,
        h("span", { class: "td-muted" }, ` (${note})`),
      );
    const other = h("input", {
      type: "text",
      class: "td-input td-w180",
      value: q.otherLabel,
      "aria-label": "Other label",
      onfocus: () => {
        if (q.labelChoice !== "other") {
          q.labelChoice = "other";
          (
            this.body.querySelector(
              "input[name=td-label][value=other]",
            ) as HTMLInputElement | null
          )?.click();
        }
      },
      oninput: () => {
        q.labelChoice = "other";
        q.otherLabel = other.value;
        renderPreview();
      },
    });
    const previewBox = h("div", { class: "td-card td-col" });
    const mergeBtn = h("button", {
      class: "td-btn td-primary td-kbd-btn",
      onclick: () => void this.decide("merge"),
    });
    const renderPreview = () => {
      const p = q.preview();
      const label = q.label();
      previewBox.replaceChildren(
        ...[
          p.blocked.length
            ? h(
                "div",
                { class: "td-error-text" },
                p.blocked
                  .map((b) => (b.tag ? `${b.tag}: ${b.reason}` : b.reason))
                  .join("; "),
              )
            : h(
                "div",
                null,
                `${fmt(p.itemCount)} items will carry `,
                h("b", null, label),
                ".",
              ),
          ...p.warnings.map((w) => h("div", { class: "td-warning-text" }, w)),
        ],
      );
      mergeBtn.replaceChildren(
        `Merge ${q.checkedTags().length} tags `,
        h("kbd", null, "M"),
      );
      mergeBtn.disabled = p.blocked.length > 0 || this.busy;
    };
    renderPreview();

    replaceChildren(
      doc,
      this.body,
      h(
        "div",
        { class: "td-row-flex td-baseline" },
        h("h1", { class: "td-group-title" }, g.suggestedLabel),
        h(
          "span",
          { class: "td-muted" },
          `${g.tags.length} tags · ${fmt(counts.reduce((a, b) => a + b, 0))} tag uses · similarity ${Math.min(...scores).toFixed(2)}–${Math.max(...scores).toFixed(2)}`,
        ),
      ),
      stale.length
        ? h(
            "div",
            { class: "td-warning-box" },
            `Changed since the search: ${stale.join(", ")}. `,
            h(
              "a",
              {
                href: "#",
                class: "td-link",
                onclick: (e: Event) => (
                  e.preventDefault(),
                  void app.findSimilar()
                ),
              },
              "Search again",
            ),
          )
        : null,
      h(
        "table",
        { class: "td-table td-group-table" },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            h("th", { class: "td-w60" }, "Merge"),
            h("th", null, "Tag"),
            h("th", null, "Category"),
            h("th", { class: "td-end td-w80" }, "Items"),
            h("th", null, "Match"),
          ),
        ),
        h(
          "tbody",
          null,
          g.tags.map((t, i) => {
            const v = views[i];
            return h(
              "tr",
              { class: v ? "" : "td-disabled" },
              h(
                "td",
                null,
                h("input", {
                  type: "checkbox",
                  checked: q.checked.has(t),
                  disabled: !v,
                  "aria-label": `Merge ${t}`,
                  onchange: () => (q.toggle(t), this.renderBody()),
                }),
              ),
              h(
                "th",
                { scope: "row", class: "td-plain-th" },
                t,
                v?.protected
                  ? h("span", { class: "td-lock" }, icon(doc, "lock", 12))
                  : null,
              ),
              h(
                "td",
                null,
                v?.categoryIds.length
                  ? v.categoryIds.map((id) => {
                      const c = cats.find((x) => x.id === id);
                      return c
                        ? app.browser.pill(c, v.categorySource === "manual")
                        : null;
                    })
                  : h("span", { class: "td-muted" }, "—"),
              ),
              h("td", { class: "td-end" }, v ? fmt(v.itemCount) : "gone"),
              h("td", { class: "td-muted" }, matchText(g, t)),
            );
          }),
        ),
      ),
      h(
        "div",
        { class: "td-grid2 td-gap20" },
        h(
          "div",
          { class: "td-col" },
          h("div", { class: "td-strong" }, "Keep as"),
          labelRadio("suggested", opts.suggested, "Title Case"),
          opts.mostUsed && opts.mostUsed !== opts.suggested
            ? labelRadio("mostUsed", opts.mostUsed, "most used")
            : null,
          h(
            "label",
            { class: "td-check" },
            h("input", {
              type: "radio",
              name: "td-label",
              value: "other",
              checked: q.labelChoice === "other",
              onchange: () => (
                (q.labelChoice = "other"),
                other.focus(),
                renderPreview()
              ),
            }),
            "Other: ",
            other,
          ),
        ),
        previewBox,
      ),
      meaningNote,
      h("div", { class: "td-grow" }),
      h(
        "div",
        { class: "td-row-flex" },
        mergeBtn,
        h(
          "button",
          {
            class: "td-btn td-kbd-btn",
            disabled: this.busy,
            onclick: () => void this.decide("keep"),
            title: "Not the same: never offer these together again",
          },
          "Keep separate ",
          h("kbd", null, "K"),
        ),
        h(
          "button",
          {
            class: "td-btn td-kbd-btn",
            disabled: this.busy,
            onclick: () => void this.decide("skip"),
          },
          "Skip ",
          h("kbd", null, "S"),
        ),
      ),
    );
  }

  private renderSide(): void {
    const h = this.app.h;
    const q = this.app.queue;
    const next: number[] = [];
    for (let i = q.pos; i < q.items.length && next.length < 14; i++)
      if (!q.items[i].decision || i === q.pos) next.push(i);
    const rest = q.items.filter(
      (it, i) => !it.decision && !next.includes(i),
    ).length;
    replaceChildren(
      this.app.doc,
      this.side,
      h("div", { class: "td-section-title" }, "Up next"),
      next.map((i) =>
        h(
          "button",
          {
            class: `td-side-item${i === q.pos ? " td-active" : ""}`,
            onclick: () => (q.goTo(i), this.render()),
          },
          h(
            "span",
            { class: "td-side-label" },
            q.items[i].group.suggestedLabel,
          ),
          h(
            "span",
            { class: "td-count" },
            String(q.items[i].group.tags.length),
          ),
        ),
      ),
      rest
        ? h("div", { class: "td-muted td-side-empty" }, `… ${fmt(rest)} more`)
        : null,
    );
  }

  private async decide(what: "merge" | "keep" | "skip"): Promise<void> {
    const app = this.app;
    const q = app.queue;
    if (this.busy || !q.current) return;
    if (what === "merge" && q.preview().blocked.length) return;
    this.busy = true;
    try {
      if (what === "merge") await q.merge();
      else if (what === "keep") await q.keepSeparate();
      else q.skip();
    } catch (e) {
      await app.overlay.alert(
        what === "merge" ? "Could not merge" : "Could not save",
        (e as Error).message,
      );
    } finally {
      this.busy = false;
    }
    app.updateSimilarCounts();
    this.render();
    this.focus();
  }

  onKey(e: KeyboardEvent): void {
    if (inTextField(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "m") void this.decide("merge");
    else if (k === "k") void this.decide("keep");
    else if (k === "s") void this.decide("skip");
    else if (e.key === "Escape") this.app.showScreen("browser");
    else return;
    e.preventDefault();
  }

  // -------------------------------------------------------------------------

  private async modelSettings(): Promise<void> {
    const app = this.app;
    const emb = app.host.embedding!;
    const h = app.h;
    const cfg: EmbeddingConfig = { ...emb.getConfig() };
    await app.overlay.panel("Model for Similar Tags by meaning", (close) => {
      const out = h("div", { class: "td-small-text" });
      const backend = h(
        "select",
        {
          class: "td-select",
          value: cfg.backend,
          onchange: () => (
            (cfg.backend = backend.value as EmbeddingConfig["backend"]),
            show()
          ),
        },
        h(
          "option",
          { value: "none", selected: cfg.backend === "none" },
          "None (spelling and used together only)",
        ),
        h(
          "option",
          { value: "transformers", selected: cfg.backend === "transformers" },
          "Model folder on this computer",
        ),
        h(
          "option",
          { value: "http", selected: cfg.backend === "http" },
          "Local server (tools/embed_server.py)",
        ),
      );
      const dir = h("input", {
        type: "text",
        class: "td-input td-grow",
        value: cfg.modelDir,
        oninput: () => (cfg.modelDir = dir.value),
      });
      const help = h("div", { class: "td-col td-model-help" });
      const renderHelp = () =>
        replaceChildren(app.doc, help, this.modelHelp(cfg.dtype));
      const dtype = h(
        "select",
        {
          class: "td-select",
          value: cfg.dtype,
          onchange: () => {
            cfg.dtype = dtype.value as EmbeddingConfig["dtype"];
            renderHelp();
          },
        },
        (["q8", "fp16", "fp32"] as const).map((d) =>
          h("option", { value: d, selected: cfg.dtype === d }, d),
        ),
      );
      const url = h("input", {
        type: "text",
        class: "td-input",
        value: cfg.serverURL,
        oninput: () => (cfg.serverURL = url.value),
      });
      const dirRow = h(
        "div",
        { class: "td-col" },
        h(
          "label",
          { class: "td-field" },
          "Model folder",
          h(
            "div",
            { class: "td-row-flex" },
            dir,
            app.host.pickFolder
              ? h(
                  "button",
                  {
                    class: "td-btn",
                    onclick: async () => {
                      const p = await app.host.pickFolder!();
                      if (p) {
                        dir.value = p;
                        cfg.modelDir = p;
                      }
                    },
                  },
                  "Choose…",
                )
              : null,
          ),
        ),
        h("label", { class: "td-field td-w110" }, "Precision", dtype),
        help,
      );
      renderHelp();
      const urlRow = h(
        "label",
        { class: "td-field" },
        "Server URL (localhost only)",
        url,
      );
      const show = () => {
        dirRow.style.display = cfg.backend === "transformers" ? "" : "none";
        urlRow.style.display = cfg.backend === "http" ? "" : "none";
      };
      show();
      const st = app.svc.getEmbeddingStatus();
      out.textContent = st.available
        ? `In use: ${st.modelId} · ${fmt(st.cachedVectors)} tags embedded`
        : st.lastError
          ? `Last error: ${st.lastError}`
          : "No model in use.";
      const save = async (test: boolean) => {
        out.textContent = "Saving…";
        try {
          await emb.configure(cfg);
          if (test && cfg.backend !== "none") {
            out.textContent = "Loading the model…";
            const r = await app.svc.testEmbedder();
            out.textContent = `Works: ${r.dimension} dimensions, ${Math.round(r.ms)} ms for 3 texts.`;
          } else out.textContent = "Saved.";
          this.render();
        } catch (e) {
          out.textContent = "";
          out.appendChild(
            h("span", { class: "td-error-text" }, (e as Error).message),
          );
        }
      };
      return h(
        "div",
        { class: "td-col td-gap" },
        h("label", { class: "td-field" }, "Compare meaning with", backend),
        dirRow,
        urlRow,
        h(
          "div",
          { class: "td-row-flex" },
          h(
            "button",
            { class: "td-btn td-primary", onclick: () => void save(true) },
            "Save and test",
          ),
          h(
            "button",
            {
              class: "td-btn",
              onclick: async () => {
                await save(false);
                close();
                void app.findSimilar();
              },
            },
            "Save and search again",
          ),
        ),
        out,
      );
    });
  }

  /** How to download the model once, for the chosen precision. */
  private modelHelp(dtype: EmbeddingConfig["dtype"]): Node[] {
    const h = this.app.h;
    const host = this.app.host;
    const d = modelDownload(dtype);
    const link = (url: string, text: string) =>
      host.openURL
        ? h(
            "a",
            {
              href: url,
              class: "td-link",
              onclick: (e: Event) => {
                e.preventDefault();
                host.openURL!(url);
              },
            },
            text,
          )
        : h("code", { class: "td-code" }, url);
    const copy = (text: string) =>
      host.copyText
        ? h(
            "button",
            {
              class: "td-btn td-small",
              onclick: (e: Event) => {
                host.copyText!(text);
                (e.currentTarget as HTMLElement).textContent = "Copied";
              },
            },
            "Copy",
          )
        : null;
    return [
      h(
        "div",
        { class: "td-hint" },
        "No model yet? Download one once (free, runs on this computer), then choose its folder above. Suggested: ",
        link(d.page, DEFAULT_MODEL),
        ".",
      ),
      h(
        "div",
        { class: "td-hint" },
        "With git and git-lfs, in a terminal (fetches only the ",
        dtype,
        " model file):",
      ),
      h(
        "div",
        { class: "td-row-flex td-model-cmd" },
        h("pre", { class: "td-code td-pre" }, d.commands),
        copy(d.commands),
      ),
      h(
        "div",
        { class: "td-hint" },
        `Then choose the folder "${d.folder}". Or download these ${d.files.length} files into one folder, keeping onnx/ as a subfolder:`,
      ),
      h(
        "ul",
        { class: "td-model-files" },
        d.files.map((f) => h("li", null, link(f.url, f.path))),
      ),
    ];
  }
}
