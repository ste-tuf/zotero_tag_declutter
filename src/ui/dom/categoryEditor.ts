/**
 * Screen B, Edit category… (ADR 0004): replaces the table area while the
 * left pane stays. Plugin data only, saved with Save; never changes tags.
 */
import type { CategoryRuleKind } from "../../backend/model/types";
import { fmt } from "../model/browserModel";
import {
  CategoryDraft,
  kindLabel,
  RULE_KINDS,
  SWATCHES,
  usesPattern,
  type DraftRule,
} from "../model/categoryDraft";
import type { App } from "./app";
import { icon, replaceChildren } from "./h";

export class CategoryEditor {
  readonly element: HTMLElement;
  readonly draft: CategoryDraft;
  private testValue = "";
  private editingWords = false;

  constructor(
    private app: App,
    categoryId: string | null,
  ) {
    this.draft = new CategoryDraft(app.svc, categoryId);
    this.element = app.h("div", { class: "td-editor" });
  }

  get categoryId(): string | null {
    return this.draft.categoryId;
  }

  bottomLinks(): Node[] {
    const h = this.app.h;
    const host = this.app.host;
    return [
      host.openText
        ? h(
            "a",
            {
              href: "#",
              class: "td-link",
              onclick: (e: Event) => (
                e.preventDefault(),
                void this.importData()
              ),
            },
            "Import…",
          )
        : null,
      host.saveText
        ? h(
            "a",
            {
              href: "#",
              class: "td-link",
              onclick: (e: Event) => (
                e.preventDefault(),
                void this.exportData()
              ),
            },
            "Export settings (JSON)…",
          )
        : null,
    ].filter((x): x is HTMLAnchorElement => !!x);
  }

  private async exportData() {
    const ok = await this.app.run("export", () =>
      this.app.host.saveText!(
        `tag-declutter-${new Date().toISOString().slice(0, 10)}.json`,
        this.app.svc.exportData(),
      ),
    );
    if (ok) this.app.overlay.toast("Settings exported");
  }

  private async importData() {
    const text = await this.app.host.openText!();
    if (text === null) return;
    const mode = await this.app.overlay.choose(
      "Import settings",
      "Merge the file's categories, rules and notes with yours, or replace yours with them? A copy of your current settings is kept.",
      [
        { label: "Replace", value: "replace" as const },
        { label: "Merge", value: "merge" as const, primary: true },
      ],
    );
    if (!mode) return;
    const ok = await this.app.run("import", async () => {
      await this.app.svc.importData(text, mode);
      return true;
    });
    if (ok) {
      this.app.overlay.toast("Settings imported");
      await this.back(true);
    }
  }

  private async back(force = false) {
    await this.app.browser.closeEditor(force);
  }

  render(): void {
    const h = this.app.h;
    const doc = this.app.doc;
    const d = this.draft;
    const f = d.fields;
    const rerender = () => this.render();

    const nameInput = h("input", {
      type: "text",
      class: "td-input td-name-input",
      value: f.name,
      "aria-label": "Name",
      oninput: () => {
        f.name = nameInput.value;
        this.renderFooter(footer);
      },
    });
    const prefixInput = h("input", {
      type: "text",
      class: "td-input",
      value: f.prefix ?? "",
      placeholder: "none",
      "aria-label": "Prefix",
      onchange: () => {
        d.setPrefix(prefixInput.value);
        rerender();
      },
    });
    const hex = h("input", {
      type: "text",
      class: "td-input td-hex",
      value: (f.color ?? "").toUpperCase(),
      maxlength: "7",
      "aria-label": "Hex colour",
      onchange: () => {
        f.color = hex.value.trim();
        rerender();
      },
    });
    const swatches = h(
      "div",
      { class: "td-swatches", role: "radiogroup", "aria-label": "Colour" },
      SWATCHES.map((c) =>
        h("button", {
          class: `td-swatch${f.color?.toLowerCase() === c ? " td-on" : ""}`,
          style: `background:${c}`,
          role: "radio",
          "aria-checked": String(f.color?.toLowerCase() === c),
          title: c.toUpperCase(),
          onclick: () => {
            f.color = c;
            rerender();
          },
        }),
      ),
      h("input", {
        type: "color",
        class: "td-color-picker",
        title: "Custom…",
        "aria-label": "Custom colour",
        value: /^#[0-9a-f]{6}$/i.test(f.color ?? "") ? f.color : "#3584e4",
        onchange: (e: Event) => {
          f.color = (e.target as HTMLInputElement).value;
          rerender();
        },
      }),
      hex,
    );
    const check = (
      label: string,
      key: "protected" | "showTopLevel",
      title: string,
    ) =>
      h(
        "label",
        { class: "td-check", title },
        h("input", {
          type: "checkbox",
          checked: !!f[key],
          onchange: (e: Event) => {
            f[key] = (e.target as HTMLInputElement).checked;
            this.renderFooter(footer);
          },
        }),
        label,
      );

    const footer = h("div", { class: "td-editor-footer" });
    this.renderFooter(footer);

    replaceChildren(
      doc,
      this.element,
      h(
        "div",
        { class: "td-row-flex td-editor-head" },
        h(
          "button",
          { class: "td-btn td-back", onclick: () => void this.back() },
          icon(doc, "back", 16),
          "Back to tags",
        ),
        h(
          "div",
          { class: "td-editor-title" },
          d.isNew ? "New category" : "Edit category",
        ),
      ),
      h(
        "div",
        { class: "td-editor-fields" },
        h("label", { class: "td-field td-w240" }, "Name", nameInput),
        h(
          "label",
          {
            class: "td-field td-w110",
            title:
              "The start of the name that marks the category, e.g. _ or @ or Methods/",
          },
          "Prefix",
          prefixInput,
        ),
        h(
          "div",
          { class: "td-field" },
          h("span", { class: "td-field-label" }, "Colour"),
          swatches,
        ),
        check(
          "Protected",
          "protected",
          "Rename only. Never merged, deleted or suggested as Similar Tags.",
        ),
        check(
          "Show top level in sidebar",
          "showTopLevel",
          "Lists each first level of this category's tag names (e.g. @SR-PrEP) under it in the left pane.",
        ),
      ),
      this.rulesSection(),
      d.builtin === "imported" ? this.likelySection() : null,
      footer,
    );
  }

  private renderFooter(footer: HTMLElement) {
    const h = this.app.h;
    const errs = this.draft.errors();
    replaceChildren(
      this.app.doc,
      footer,
      h(
        "span",
        { class: "td-grow td-muted" },
        errs.length
          ? h("span", { class: "td-error-text" }, errs[0])
          : "Stored on this computer only. Never changes your tags.",
      ),
      h(
        "button",
        {
          class: "td-btn",
          disabled: !this.draft.dirty && !this.draft.isNew,
          onclick: () => this.discard(),
        },
        "Discard",
      ),
      h(
        "button",
        {
          class: "td-btn td-primary",
          disabled: errs.length > 0,
          onclick: () => void this.save(),
        },
        "Save",
      ),
    );
  }

  private discard() {
    const fresh = new CategoryDraft(this.app.svc, this.draft.categoryId);
    Object.assign(this.draft, { fields: fresh.fields, rules: fresh.rules });
    if (this.draft.isNew) void this.back(true);
    else this.render();
  }

  private async save() {
    const id = await this.app.run("save the category", () => this.draft.save());
    if (!id) return;
    this.app.overlay.toast("Category saved");
    if (this.draft.isNew) {
      // reopen on the saved category
      this.app.browser.openEditor(new CategoryEditor(this.app, id));
    } else this.render();
  }

  private rulesSection(): HTMLElement {
    const h = this.app.h;
    const d = this.draft;
    const rows = d.rules.map((r, i) => this.ruleRow(r, i));
    const matched = d.testTag(this.testValue.trim());
    const testInput = h("input", {
      type: "text",
      class: "td-input td-w240",
      value: this.testValue,
      list: "td-test-tags",
      placeholder: "Type a tag name",
      oninput: () => {
        this.testValue = testInput.value;
        const m = d.testTag(this.testValue.trim());
        result.replaceChildren(this.testResult(m));
      },
    });
    const result = h("span", null, this.testResult(matched));
    return h(
      "div",
      { class: "td-rules" },
      h(
        "div",
        { class: "td-row-flex" },
        h("div", { class: "td-h2 td-grow" }, "Category Rules"),
        h(
          "button",
          {
            class: "td-btn",
            onclick: () => {
              d.addRule("prefix");
              this.render();
              (
                this.element.querySelector(
                  ".td-rule-row:last-child .td-pattern",
                ) as HTMLInputElement | null
              )?.focus();
            },
          },
          "+ Add rule",
        ),
      ),
      h(
        "div",
        { class: "td-muted" },
        "A category set by hand overrides rules. A tag is in every category whose rules match its whole name.",
      ),
      h(
        "table",
        { class: "td-table td-rules-table" },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            h("th", { class: "td-w30" }, "On"),
            h("th", { class: "td-w140" }, "Rule"),
            h("th", null, "Pattern"),
            h("th", { class: "td-w60", title: "Case sensitive" }, "Aa"),
            h("th", { class: "td-end td-w80" }, "Matches"),
            h("th", { class: "td-w160" }, "Example"),
            h("th", { class: "td-w80" }, ""),
          ),
        ),
        h(
          "tbody",
          null,
          rows.length
            ? rows
            : h(
                "tr",
                null,
                h(
                  "td",
                  { colspan: "7", class: "td-muted" },
                  "No rules: only tags set by hand are in this category.",
                ),
              ),
        ),
      ),
      h(
        "label",
        { class: "td-row-flex td-test" },
        "Test a tag",
        testInput,
        result,
      ),
      h(
        "datalist",
        { id: "td-test-tags" },
        this.app.svc
          .getTags({ text: this.testValue.slice(0, 3) })
          .slice(0, 30)
          .map((v) => h("option", { value: v.name })),
      ),
    );
  }

  private testResult(m: DraftRule[]): Node | string {
    const h = this.app.h;
    if (!this.testValue.trim()) return "";
    return m.length
      ? h(
          "span",
          { class: "td-ok-text" },
          `✓ ${m.map((r) => kindLabel(r.kind) + (r.pattern ? ` ${r.pattern}` : "")).join(", ")}`,
        )
      : h("span", { class: "td-muted" }, "✗ No rule of this category matches");
  }

  private ruleRow(r: DraftRule, i: number): HTMLElement {
    const h = this.app.h;
    const doc = this.app.doc;
    const d = this.draft;
    const err = d.ruleError(r);
    const count = d.matchCount(r);
    const example = d.example(r);
    const update = (patch: Partial<DraftRule>) => {
      d.updateRule(r.key, patch);
      this.render();
    };
    const pattern = h("input", {
      type: "text",
      class: `td-input td-pattern${err ? " td-invalid" : ""}`,
      value: r.pattern,
      disabled: !usesPattern(r.kind),
      placeholder: usesPattern(r.kind)
        ? ""
        : r.kind === "zoteroAutomatic"
          ? "Automatic tag (type 1)"
          : "Connecting words, inverted headings…",
      "aria-label": "Pattern",
      "aria-invalid": err ? "true" : undefined,
      onchange: () => update({ pattern: pattern.value }),
    });
    return h(
      "tr",
      { class: `td-rule-row${r.enabled ? "" : " td-disabled"}` },
      h(
        "td",
        null,
        h("input", {
          type: "checkbox",
          checked: r.enabled,
          "aria-label": "Rule on",
          onchange: (e: Event) =>
            update({ enabled: (e.target as HTMLInputElement).checked }),
        }),
      ),
      h(
        "td",
        null,
        h(
          "select",
          {
            class: "td-select",
            "aria-label": "Rule kind",
            value: r.kind,
            onchange: (e: Event) =>
              update({
                kind: (e.target as HTMLSelectElement).value as CategoryRuleKind,
              }),
          },
          RULE_KINDS.map((k) =>
            h(
              "option",
              { value: k.kind, selected: k.kind === r.kind },
              k.label,
            ),
          ),
        ),
      ),
      h(
        "td",
        null,
        pattern,
        err && usesPattern(r.kind)
          ? h("div", { class: "td-error-text" }, err)
          : null,
      ),
      h(
        "td",
        null,
        usesPattern(r.kind)
          ? h("input", {
              type: "checkbox",
              checked: r.caseSensitive,
              "aria-label": "Case sensitive",
              onchange: (e: Event) =>
                update({
                  caseSensitive: (e.target as HTMLInputElement).checked,
                }),
            })
          : null,
      ),
      h("td", { class: "td-end" }, count === null ? "—" : fmt(count)),
      h(
        "td",
        { class: "td-muted td-ellipsis", title: example ?? "" },
        example ?? "",
      ),
      h(
        "td",
        { class: "td-nowrap" },
        h(
          "button",
          {
            class: "td-icon-btn",
            title: "Move up",
            disabled: i === 0,
            onclick: () => (d.moveRule(r.key, -1), this.render()),
          },
          icon(doc, "up", 14),
        ),
        h(
          "button",
          {
            class: "td-icon-btn",
            title: "Move down",
            disabled: i === d.rules.length - 1,
            onclick: () => (d.moveRule(r.key, 1), this.render()),
          },
          icon(doc, "down", 14),
        ),
        h(
          "button",
          {
            class: "td-icon-btn",
            title: "Delete rule",
            onclick: () => (d.removeRule(r.key), this.render()),
          },
          icon(doc, "x", 14),
        ),
      ),
    );
  }

  private likelySection(): HTMLElement | null {
    const h = this.app.h;
    const app = this.app;
    const n = app.svc.getStats().likelyImportedOutsideImported;
    const words = app.svc.getSettings().connectingWords;
    const area = h("textarea", { class: "td-input", rows: "3" });
    area.value = words.join(", ");
    return h(
      "div",
      { class: "td-warning-box td-row-top" },
      icon(app.doc, "warn", 18),
      h(
        "div",
        { class: "td-grow td-col" },
        h(
          "b",
          null,
          n
            ? `${fmt(n)} tags with no Imported category look Imported`
            : "No other tag looks Imported",
        ),
        h(
          "div",
          null,
          "They contain words like ",
          h("b", null, words.slice(0, 3).join(", ")),
          ", as subject headings do, or read like “Heading, Inverted”.",
        ),
        this.editingWords
          ? h(
              "div",
              { class: "td-col" },
              h(
                "label",
                { class: "td-field" },
                "Connecting words (comma separated)",
                area,
              ),
              h(
                "div",
                { class: "td-row-flex" },
                h(
                  "button",
                  {
                    class: "td-btn td-primary",
                    onclick: async () => {
                      const list = area.value
                        .split(",")
                        .map((w) => w.trim().toLowerCase())
                        .filter(Boolean);
                      await app.run("save the connecting words", () =>
                        app.svc.updateSettings({ connectingWords: list }),
                      );
                      this.editingWords = false;
                      this.render();
                    },
                  },
                  "Save words",
                ),
                h(
                  "button",
                  {
                    class: "td-btn",
                    onclick: () => ((this.editingWords = false), this.render()),
                  },
                  "Cancel",
                ),
              ),
            )
          : h(
              "div",
              { class: "td-row-flex" },
              n
                ? h(
                    "button",
                    {
                      class: "td-btn td-primary",
                      onclick: async () => {
                        if (await app.browser.closeEditor()) {
                          app.model.setScope({ kind: "all" });
                          app.model.setChip("likelyImported");
                          app.browser.refresh();
                        }
                      },
                    },
                    `Review ${fmt(n)} tags`,
                  )
                : null,
              h(
                "button",
                {
                  class: "td-btn",
                  onclick: () => ((this.editingWords = true), this.render()),
                },
                "Edit connecting words",
              ),
            ),
      ),
    );
  }
}
