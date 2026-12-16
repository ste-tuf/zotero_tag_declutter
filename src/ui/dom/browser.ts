/**
 * Screen A, the tag browser (ADR 0004): categories and Projects on the left,
 * the virtualised tag table in the middle (ADR 0006), the selected tags on
 * the right. Edit category… replaces the table and right pane.
 */
import type { TagCategory, TagView } from "../../backend/model/types";
import {
  fmt,
  levels,
  MAX_TAG_LEVELS,
  projectOf,
  sameScope,
  type Chip,
  type Scope,
  type SidebarEntry,
} from "../model/browserModel";
import { kindLabel } from "../model/categoryDraft";
import type { SortKey } from "../model/tagRows";
import type { App } from "./app";
import type { CategoryEditor } from "./categoryEditor";
import { icon, inTextField, replaceChildren } from "./h";
import {
  SimpleTable,
  type TableColumn,
  type TableOptions,
  type TableView,
} from "./table";

const COLUMNS: TableColumn[] = [
  { key: "name", label: "Tag", flex: 4 },
  { key: "category", label: "Category", flex: 2 },
  { key: "project", label: "Project", flex: 2 },
  { key: "count", label: "Items", width: 70, align: "end" },
  { key: "similar", label: "Similar tags", width: 96, align: "end" },
];

export class BrowserScreen {
  readonly element: HTMLElement;
  private toolbar: HTMLElement;
  private search: HTMLInputElement;
  private chips: HTMLElement;
  private queueBtn: HTMLElement;
  private sidebar: HTMLElement;
  private center: HTMLElement;
  private tableWrap: HTMLElement;
  private inspector: HTMLElement;
  private table: TableView;
  private editor: CategoryEditor | null = null;
  /** Bumped on every inspector render, to drop late async results. */
  private inspectorToken = 0;
  private lastSelectionKey = "";

  constructor(private app: App) {
    const h = app.h;
    this.search = h("input", {
      type: "search",
      class: "td-search-input",
      placeholder: "Search tags",
      "aria-label": "Search tags",
      oninput: () => {
        app.model.setText(this.search.value);
        this.refreshTable();
      },
      onkeydown: (e: KeyboardEvent) => {
        if (e.key === "Escape" && this.search.value) {
          this.search.value = "";
          app.model.setText("");
          this.refreshTable();
        } else if (e.key === "ArrowDown" || e.key === "Enter") {
          this.table.focus();
        }
      },
    });
    this.chips = h("div", {
      class: "td-chips",
      role: "group",
      "aria-label": "Filter",
    });
    this.queueBtn = h("button", {
      class: "td-btn td-primary td-queue-btn",
      onclick: () => app.showScreen("queue"),
    });
    this.toolbar = h(
      "div",
      { class: "td-toolbar" },
      h("label", { class: "td-search" }, icon(app.doc, "search"), this.search),
      this.chips,
      h("div", { class: "td-grow" }),
      this.queueBtn,
    );
    this.sidebar = h("nav", {
      class: "td-sidebar",
      "aria-label": "Categories",
    });
    this.tableWrap = h("div", { class: "td-table-wrap" });
    this.center = h("div", { class: "td-center" }, this.tableWrap);
    this.inspector = h("aside", {
      class: "td-inspector",
      "aria-label": "Selected tags",
    });
    this.element = h(
      "div",
      { class: "td-browser" },
      this.toolbar,
      h(
        "div",
        { class: "td-panes" },
        this.sidebar,
        this.center,
        this.inspector,
      ),
    );

    const opts: TableOptions = {
      id: "td-tag-table",
      columns: COLUMNS,
      rowCount: () => app.model.rows().length,
      renderCell: (i, key, cell) => this.renderCell(i, key, cell),
      rowString: (i) => app.model.rows()[i]?.name ?? "",
      onSelect: (indices) => {
        const rows = app.model.rows();
        app.model.setSelection(
          indices.map((i) => rows[i]?.name).filter(Boolean),
        );
        this.selectionChanged();
      },
      onContextMenu: (e) => this.tagMenu(e),
      onActivate: (i) => {
        const name = app.model.rows()[i]?.name;
        if (name) void app.renameTag(name);
      },
      onSort: (key) => {
        const cur = app.model.sort;
        const k = key as SortKey;
        app.model.setSort({
          key: k,
          dir:
            cur.key === k
              ? (-cur.dir as 1 | -1)
              : k === "count" || k === "similar"
                ? -1
                : 1,
        });
        this.refreshTable();
      },
      onKeyDown: (e) => {
        if (
          e.key === "Delete" ||
          (e.key === "Backspace" && (e.metaKey || e.ctrlKey))
        ) {
          void app.deleteTags([...app.model.selected]);
          return true;
        }
        if (e.key === "a" && (e.ctrlKey || e.metaKey)) {
          // every matching tag, from the data (ADR 0006)
          app.model.selectAll();
          this.syncTableSelection();
          this.selectionChanged();
          e.preventDefault();
          return true;
        }
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          const row = this.focusRow();
          if (row?.hasChildren && row.collapsed === (e.key === "ArrowRight")) {
            app.model.toggleCollapsed(row.name);
            this.refreshTable();
            return true;
          }
        }
        return false;
      },
      sortState: () => app.model.sort,
      onToggle: (i) => {
        const row = app.model.rows()[i];
        if (row?.hasChildren) {
          app.model.toggleCollapsed(row.name);
          this.refreshTable();
        }
      },
    };
    this.table = app.host.createTable?.(opts) ?? new SimpleTable(app.doc, opts);
    this.tableWrap.appendChild(this.table.element);
  }

  destroy(): void {
    this.table.destroy();
  }

  private focusRow() {
    const sel = [...this.app.model.selected];
    if (sel.length !== 1) return undefined;
    return this.app.model.rows().find((r) => r.name === sel[0]);
  }

  // -------------------------------------------------------------------------

  refresh(): void {
    if (this.editor) {
      this.editor.render();
      this.renderSidebar();
      this.renderToolbar();
      this.app.setBottomRight(...this.editor.bottomLinks());
      return;
    }
    this.renderToolbar();
    this.renderSidebar();
    this.refreshTable(false);
    this.lastSelectionKey = "";
    this.renderInspector();
  }

  /** Rows changed: redraw the table, keep the selection by name. */
  refreshTable(scrollToSelection = true): void {
    this.table.refresh();
    this.syncTableSelection(scrollToSelection);
    this.renderChips();
    this.renderStatus();
  }

  private syncTableSelection(scroll = false): void {
    const rows = this.app.model.rows();
    const idx: number[] = [];
    rows.forEach((r, i) => this.app.model.selected.has(r.name) && idx.push(i));
    this.table.setSelection(idx);
    if (scroll && idx.length) this.table.scrollToRow(idx[0]);
  }

  private selectionChanged(): void {
    this.renderStatus();
    this.renderInspector();
  }

  private renderStatus(): void {
    if (!this.editor) this.app.setBottomRight(this.app.model.statusText());
  }

  renderToolbar(): void {
    this.renderChips();
    const q = this.app.queue;
    const h = this.app.h;
    const open = q.items.filter((i) => !i.decision).length;
    this.queueBtn.replaceChildren(
      "Review queue ",
      h(
        "span",
        { class: "td-badge" },
        q.running ? "…" : q.status === "error" ? "!" : fmt(open),
      ),
    );
    this.queueBtn.title = q.running
      ? "Finding Similar Tags…"
      : `${fmt(open)} groups of Similar Tags to review`;
  }

  private renderChips(): void {
    const h = this.app.h;
    const m = this.app.model;
    const counts = m.chipCounts();
    const chip = (c: Chip, label: string, extra?: string) =>
      h(
        "button",
        {
          class: `td-chip${m.chip === c ? " td-chip-on" : ""}${extra ? " " + extra : ""}`,
          "aria-pressed": String(m.chip === c),
          title:
            c === "unused"
              ? "Tags on no item"
              : c === "likelyImported"
                ? "Tags that look like imported subject headings but are not in Imported"
                : undefined,
          onclick: () => {
            m.setChip(m.chip === c && c !== "all" ? "all" : c);
            this.refreshTable();
          },
        },
        c === "likelyImported" ? icon(this.app.doc, "warn", 12) : null,
        `${label} ${fmt(counts[c])}`,
      );
    replaceChildren(
      this.app.doc,
      this.chips,
      chip("all", m.scope.kind === "all" ? "All" : m.scopeLabel()),
      chip("unused", "Unused"),
      counts.likelyImported || m.chip === "likelyImported"
        ? chip("likelyImported", "Likely Imported", "td-chip-warn")
        : null,
    );
  }

  // -------------------------------------------------------------------------
  // Left pane
  // -------------------------------------------------------------------------

  private renderSidebar(): void {
    const h = this.app.h;
    const doc = this.app.doc;
    const m = this.app.model;
    const { categories, sections } = m.sidebar();
    const entry = (e: SidebarEntry, nested = false) => {
      const active = sameScope(m.scope, e.scope) && !this.editorFor(e);
      const dot =
        e.scope.kind === "category"
          ? h("span", {
              class: "td-dot",
              style: `background:${e.color ?? "#77767b"}`,
            })
          : e.scope.kind === "none"
            ? h("span", { class: "td-dot td-dot-none" })
            : e.scope.kind === "all"
              ? h("span", { class: "td-dot", style: "background:#3584e4" })
              : null;
      return h(
        "div",
        {
          class: `td-side-item${active ? " td-active" : ""}${nested ? " td-nested" : ""}${this.editorFor(e) ? " td-editing" : ""}`,
          role: "button",
          tabindex: "0",
          "aria-current": active ? "true" : undefined,
          onclick: () => this.selectScope(e.scope),
          onkeydown: (ev: KeyboardEvent) => {
            if (ev.key === "Enter" || ev.key === " ") {
              ev.preventDefault();
              this.selectScope(e.scope);
            }
          },
          oncontextmenu: (ev: MouseEvent) => {
            ev.preventDefault();
            this.sideMenu(ev, e);
          },
        },
        dot,
        h(
          "span",
          { class: "td-side-label" },
          e.label,
          e.prefix
            ? h("span", { class: "td-muted td-prefix" }, e.prefix)
            : null,
          e.protected
            ? h(
                "span",
                {
                  class: "td-lock",
                  title: "Protected: never merged or deleted",
                },
                icon(doc, "lock", 12),
              )
            : null,
        ),
        h("span", { class: "td-count" }, fmt(e.count)),
      );
    };
    replaceChildren(
      doc,
      this.sidebar,
      h("div", { class: "td-section-title" }, "Categories"),
      categories.map((e) => entry(e)),
      h(
        "a",
        {
          href: "#",
          class: "td-link td-side-add",
          onclick: (e: Event) => (
            e.preventDefault(),
            this.app.editCategory(null)
          ),
        },
        "+ New category",
      ),
      sections.map((s) => [
        h("div", { class: "td-section-title" }, s.category.name),
        s.entries.length
          ? s.entries.map((e) => entry(e, true))
          : h("div", { class: "td-muted td-side-empty" }, "No tags yet"),
      ]),
    );
  }

  private editorFor(e: SidebarEntry): boolean {
    return (
      !!this.editor &&
      e.scope.kind === "category" &&
      this.editor.categoryId === e.scope.id
    );
  }

  private async selectScope(scope: Scope): Promise<void> {
    if (this.editor && !(await this.closeEditor())) return;
    this.app.model.setScope(scope);
    this.renderSidebar();
    this.refreshTable(false);
    this.lastSelectionKey = "";
    this.renderInspector();
  }

  private sideMenu(ev: MouseEvent, e: SidebarEntry): void {
    const app = this.app;
    const s = e.scope;
    if (s.kind === "category" && e.category) {
      const cat = e.category;
      app.overlay.menu(ev.clientX, ev.clientY, [
        { label: "Edit category…", onClick: () => app.editCategory(cat.id) },
        { label: "Rename…", onClick: () => void this.renameCategory(cat) },
        { label: "New category…", onClick: () => app.editCategory(null) },
        "-",
        {
          label: "Delete category",
          danger: true,
          onClick: () => void this.deleteCategory(cat),
        },
      ]);
    } else if (s.kind === "top") {
      app.overlay.menu(ev.clientX, ev.clientY, [
        {
          label: `Rename ${s.top}…`,
          onClick: () => void this.renameTop(s.top),
        },
        {
          label: "Edit category…",
          onClick: () => app.editCategory(s.categoryId),
        },
      ]);
    } else {
      app.overlay.menu(ev.clientX, ev.clientY, [
        { label: "New category…", onClick: () => app.editCategory(null) },
      ]);
    }
  }

  private async renameCategory(cat: TagCategory): Promise<void> {
    const name = await this.app.overlay.prompt({
      title: "Rename category",
      label: "Name",
      value: cat.name,
      validate: (v) => (v.trim() ? null : "Enter a name"),
    });
    if (name !== null)
      await this.app.run("rename the category", () =>
        this.app.svc.updateCategory(cat.id, { name: name.trim() }),
      );
  }

  private async deleteCategory(cat: TagCategory): Promise<void> {
    const n = this.app.svc.getTags({ categoryId: cat.id }).length;
    const ok = await this.app.overlay.confirm({
      title: `Delete the category “${cat.name}”?`,
      body: `Its rules and the tags set to it by hand are removed from the category. The ${fmt(n)} tags themselves are not changed.`,
      okLabel: "Delete category",
      danger: true,
    });
    if (!ok) return;
    if (sameScope(this.app.model.scope, { kind: "category", id: cat.id }))
      this.app.model.setScope({ kind: "all" });
    await this.app.run("delete the category", () =>
      this.app.svc.deleteCategory(cat.id),
    );
  }

  /** Rename a top level (`@SR-PrEP`): every tag under it moves. */
  private async renameTop(top: string): Promise<void> {
    const app = this.app;
    const tags = app.svc
      .getTags()
      .filter((v) => v.name === top || v.name.startsWith(top + "/"))
      .map((v) => v.name);
    const plan = (next: string): [string, string][] =>
      tags.map((t): [string, string] => [t, next + t.slice(top.length)]);
    const next = await app.overlay.prompt({
      title: `Rename ${top}`,
      label: `New top level for ${fmt(tags.length)} tags`,
      value: top,
      validate: (v) =>
        !v.trim()
          ? "Enter a name"
          : v.includes("/")
            ? "A top level has no /"
            : v.trim() === top
              ? "Same name"
              : null,
      preview: (v) => app.svc.previewRenameMany(plan(v.trim())),
      okLabel: "Rename",
    });
    if (next === null) return;
    const ok = await app.run("rename", () =>
      app.svc.renameMany(plan(next.trim())),
    );
    if (ok && app.model.scope.kind === "top")
      app.model.setScope({ ...app.model.scope, top: next.trim() });
  }

  // -------------------------------------------------------------------------
  // Table cells and menu
  // -------------------------------------------------------------------------

  private renderCell(i: number, key: string, cell: HTMLElement): void {
    const h = this.app.h;
    const row = this.app.model.rows()[i];
    if (!row) return;
    const v = row.view;
    switch (key) {
      case "name": {
        cell.title = v.name;
        cell.style.paddingLeft = `${6 + row.depth * 18}px`;
        cell.append(
          row.hasChildren
            ? h(
                "span",
                {
                  class: "td-twisty",
                  "data-index": String(i),
                  role: "button",
                  "aria-label": row.collapsed ? "Expand" : "Collapse",
                },
                row.collapsed ? "▶" : "▼",
              )
            : h("span", { class: "td-twisty-space" }, row.depth ? "└" : ""),
          row.pathPrefix ? h("span", { class: "td-path" }, row.pathPrefix) : "",
          h("span", { class: "td-leaf" }, row.label),
        );
        if (
          v.likelyImportedReasons.length &&
          this.app.model.isLikelyImported(v)
        ) {
          const w = h(
            "span",
            {
              class: "td-warn-icon",
              title: `Likely Imported: ${v.likelyImportedReasons.join(", ")}`,
            },
            icon(this.app.doc, "warn", 13),
          );
          cell.append(w);
        }
        if (v.synonymOf)
          cell.append(
            h(
              "span",
              { class: "td-muted", title: `Merged into ${v.synonymOf} before` },
              ` ≈ ${v.synonymOf}`,
            ),
          );
        break;
      }
      case "category": {
        if (!v.categoryIds.length) {
          cell.append(h("span", { class: "td-muted" }, "—"));
          break;
        }
        const cats = this.app.model.categories();
        for (const id of v.categoryIds) {
          const c = cats.find((x) => x.id === id);
          if (c) cell.append(this.pill(c, v.categorySource === "manual"));
        }
        break;
      }
      case "project":
        cell.append(projectOf(v.name) ?? h("span", { class: "td-muted" }, "—"));
        break;
      case "count":
        cell.append(fmt(v.itemCount));
        break;
      case "similar": {
        const n = this.app.model.similarCounts.get(v.name);
        cell.append(
          n
            ? h("span", { class: "td-similar" }, String(n))
            : h("span", { class: "td-muted" }, "—"),
        );
        break;
      }
    }
  }

  pill(c: TagCategory, manual = false): HTMLElement {
    const color = c.color ?? "#77767b";
    return this.app.h(
      "span",
      {
        class: "td-pill",
        style: `--pill:${color}`,
        title: manual ? `${c.name} (set by hand)` : c.name,
      },
      c.name,
      manual ? " ✎" : "",
    );
  }

  private tagMenu(e: MouseEvent): void {
    const app = this.app;
    const tags = [...app.model.selected];
    if (!tags.length) return;
    const one = tags.length === 1;
    app.overlay.menu(e.clientX, e.clientY, [
      {
        label: "Rename…",
        disabled: !one,
        onClick: () => void app.renameTag(tags[0]),
      },
      {
        label: one ? "Merge into…" : `Merge ${tags.length} tags into…`,
        onClick: () => void app.mergeInto(tags),
      },
      "-",
      {
        label: one ? "Delete" : `Delete ${tags.length} tags`,
        danger: true,
        onClick: () => void app.deleteTags(tags),
      },
    ]);
  }

  onKey(e: KeyboardEvent): void {
    if (this.editor) return;
    if ((e.ctrlKey || e.metaKey) && e.key === "f") {
      e.preventDefault();
      this.search.focus();
      this.search.select();
    } else if (e.key === "/" && !inTextField(e)) {
      e.preventDefault();
      this.search.focus();
    }
  }

  // -------------------------------------------------------------------------
  // Edit category… (screen B) in place of the table and right pane
  // -------------------------------------------------------------------------

  openEditor(editor: CategoryEditor): void {
    this.editor = editor;
    this.element.classList.add("td-editing-category");
    this.center.replaceChildren(editor.element);
    this.refresh();
  }

  /** Back to tags. False if the user kept unsaved changes. */
  async closeEditor(force = false): Promise<boolean> {
    if (!this.editor) return true;
    if (!force && this.editor.draft.dirty) {
      const choice = await this.app.overlay.choose(
        "Discard your changes to this category?",
        "The category's changes are not saved.",
        [{ label: "Discard", value: true }],
      );
      if (!choice) return false;
    }
    this.editor = null;
    this.element.classList.remove("td-editing-category");
    this.center.replaceChildren(this.tableWrap);
    this.refresh();
    return true;
  }

  // -------------------------------------------------------------------------
  // Right pane
  // -------------------------------------------------------------------------

  renderInspector(): void {
    if (this.editor) return;
    const key = [...this.app.model.selected].sort().join("\n");
    // keep fields being typed in when only counts changed
    if (
      key === this.lastSelectionKey &&
      this.inspector.contains(this.app.doc.activeElement)
    )
      return;
    this.lastSelectionKey = key;
    const token = ++this.inspectorToken;
    const views = this.app.model.selectedViews();
    replaceChildren(
      this.app.doc,
      this.inspector,
      views.length ? this.tagsPanel(views, token) : this.scopePanel(),
    );
  }

  private stale(token: number): boolean {
    return token !== this.inspectorToken;
  }

  private scopePanel(): HTMLElement {
    const h = this.app.h;
    const app = this.app;
    const m = app.model;
    const cat = m.scopeCategory();
    if (!cat) {
      const st = app.svc.getStats();
      return h(
        "div",
        { class: "td-panel" },
        h("div", { class: "td-section-title" }, "Library"),
        h("div", { class: "td-big" }, `${fmt(st.tags)} tags`),
        h(
          "div",
          { class: "td-muted" },
          `${fmt(st.uncategorised)} in no category · ${fmt(st.unused)} unused`,
        ),
        h(
          "p",
          { class: "td-hint" },
          "Select tags in the table to rename, merge, file or delete them. Right-click a category to edit its rules.",
        ),
        st.likelyImportedOutsideImported
          ? this.likelyBox(st.likelyImportedOutsideImported)
          : null,
      );
    }
    const tags = app.svc.getTags({ categoryId: cat.id });
    const manual = tags.filter((v) => v.categorySource === "manual").length;
    const rules = app.svc.getRules().filter((r) => r.categoryId === cat.id);
    const st = app.svc.getStats();
    return h(
      "div",
      { class: "td-panel" },
      h("div", { class: "td-section-title" }, "Selected category"),
      h(
        "div",
        { class: "td-big td-row-flex" },
        h("span", {
          class: "td-dot td-dot-big",
          style: `background:${cat.color ?? "#77767b"}`,
        }),
        cat.name,
        cat.protected
          ? h(
              "span",
              { class: "td-lock", title: "Protected" },
              icon(app.doc, "lock", 14),
            )
          : null,
      ),
      h(
        "div",
        { class: "td-muted" },
        `${fmt(tags.length)} tags${manual ? ` (${fmt(manual)} set by hand)` : ""}`,
      ),
      cat.description ? h("p", { class: "td-hint" }, cat.description) : null,
      h(
        "div",
        { class: "td-row-flex td-sep" },
        h("div", { class: "td-section-title td-grow" }, "Category rules"),
        h(
          "a",
          {
            href: "#",
            class: "td-link",
            onclick: (e: Event) => (
              e.preventDefault(),
              app.editCategory(cat.id)
            ),
          },
          "Edit…",
        ),
      ),
      rules.length
        ? rules.map((r) => {
            let n: number | null = null;
            try {
              n = app.svc.previewRule({ ...r }).matches.length;
            } catch {
              n = null;
            }
            return h(
              "div",
              { class: `td-card${r.enabled ? "" : " td-disabled"}` },
              h(
                "div",
                { class: "td-row-flex" },
                h("b", { class: "td-grow" }, kindLabel(r.kind)),
                n === null ? "!" : fmt(n),
              ),
              r.pattern
                ? h("code", { class: "td-code" }, r.pattern)
                : h(
                    "div",
                    { class: "td-muted" },
                    r.kind === "zoteroAutomatic"
                      ? "Automatic tag (type 1)"
                      : "Connecting words, inverted headings…",
                  ),
              r.enabled ? null : h("div", { class: "td-muted" }, "Off"),
            );
          })
        : h(
            "div",
            { class: "td-muted" },
            "No rules: only tags set by hand are in this category.",
          ),
      cat.builtin === "imported" && st.likelyImportedOutsideImported
        ? this.likelyBox(st.likelyImportedOutsideImported)
        : null,
    );
  }

  private likelyBox(n: number): HTMLElement {
    const h = this.app.h;
    return h(
      "div",
      { class: "td-warning-box" },
      h(
        "b",
        null,
        `${fmt(n)} tag${n === 1 ? "" : "s"} with no Imported category look Imported`,
      ),
      h(
        "a",
        {
          href: "#",
          class: "td-link",
          onclick: (e: Event) => {
            e.preventDefault();
            this.app.model.setScope({ kind: "all" });
            this.app.model.setChip("likelyImported");
            this.refresh();
          },
        },
        "Review them",
      ),
    );
  }

  private tagsPanel(views: TagView[], token: number): HTMLElement {
    const h = this.app.h;
    const app = this.app;
    const doc = app.doc;
    const names = views.map((v) => v.name);
    const one = views.length === 1 ? views[0] : null;
    const items = app.model.selectedItemCount();
    const panel = h("div", { class: "td-panel" });
    const add = (...c: (Node | null)[]) =>
      c.forEach((x) => x && panel.appendChild(x));

    add(
      h(
        "div",
        { class: "td-section-title" },
        one ? "Selected tag" : "Selected tags",
      ),
      h(
        "div",
        { class: "td-big td-break" },
        one ? one.name : `${fmt(views.length)} tags selected`,
      ),
      h(
        "div",
        { class: "td-muted td-break" },
        one
          ? ""
          : names.slice(0, 6).join(", ") +
              (names.length > 6 ? "…" : "") +
              " · ",
        `${fmt(items)} item${items === 1 ? "" : "s"}`,
        one?.zoteroTypes.includes(1) ? " · Zotero flag: automatic" : "",
      ),
    );
    if (one?.likelyImportedReasons.length)
      add(
        h(
          "div",
          { class: "td-warning-box" },
          icon(doc, "warn", 13),
          ` Looks imported: ${one.likelyImportedReasons.join(", ")}`,
        ),
      );
    if (one?.synonymOf)
      add(
        h(
          "div",
          { class: "td-hint" },
          `A former name of “${one.synonymOf}” (merged before).`,
        ),
      );

    // Category and Project
    add(
      h(
        "div",
        { class: "td-grid2" },
        this.categoryField(views),
        this.projectField(views),
      ),
    );
    // Parent tag
    add(this.parentField(views));

    // Merge (several) or Rename (one)
    if (!one) add(this.mergeBox(names));
    add(
      h(
        "div",
        { class: "td-row-flex td-actions" },
        one
          ? h(
              "button",
              { class: "td-btn", onclick: () => void app.renameTag(one.name) },
              "Rename…",
            )
          : null,
        one
          ? h(
              "button",
              {
                class: "td-btn",
                onclick: () => void app.mergeInto([one.name]),
              },
              "Merge into…",
            )
          : null,
        h(
          "button",
          {
            class: "td-btn td-danger-btn-quiet",
            onclick: () => void app.deleteTags(names),
          },
          one ? "Delete" : `Delete ${views.length}`,
        ),
      ),
    );

    // Also similar (async)
    const similar = h(
      "div",
      { class: "td-sep" },
      h("div", { class: "td-section-title" }, "Also similar"),
      h("div", { class: "td-muted" }, "…"),
    );
    add(similar);
    void this.fillSimilar(similar, names, token);

    if (one) {
      const co = app.svc.getCooccurring(one.name, 6);
      if (co.length)
        add(
          h(
            "div",
            { class: "td-sep" },
            h("div", { class: "td-section-title" }, "Used together with"),
            h(
              "div",
              { class: "td-taglist" },
              co.map((c) =>
                h(
                  "button",
                  {
                    class: "td-tagchip",
                    title: `${c.shared} shared items`,
                    onclick: () => this.reveal(c.tag),
                  },
                  `${c.tag} `,
                  h("span", { class: "td-muted" }, String(c.shared)),
                ),
              ),
            ),
          ),
        );
      const itemsBox = h(
        "div",
        { class: "td-sep" },
        h("div", { class: "td-section-title" }, "Items"),
        h("div", { class: "td-muted" }, "…"),
      );
      add(itemsBox);
      void this.fillItems(itemsBox, one, token);
      add(this.noteField(one));
    }
    return panel;
  }

  private categoryField(views: TagView[]): HTMLElement {
    const h = this.app.h;
    const app = this.app;
    const cats = app.model.categories();
    const names = views.map((v) => v.name);
    const allRule = views.every((v) => v.categorySource !== "manual");
    const manualKeys = new Set(
      views
        .filter((v) => v.categorySource === "manual")
        .map((v) => v.categoryIds.join(",")),
    );
    const current = allRule
      ? "__rules"
      : manualKeys.size === 1 &&
          views.every((v) => v.categorySource === "manual")
        ? (() => {
            const ids = [...manualKeys][0];
            return ids === ""
              ? "__none"
              : ids.includes(",")
                ? "__several"
                : ids;
          })()
        : "__mixed";
    const ruleText = allRule
      ? (() => {
          const ids = new Set(views.flatMap((v) => v.categoryIds));
          return ids.size
            ? `By rules (${cats
                .filter((c) => ids.has(c.id))
                .map((c) => c.name)
                .join(", ")})`
            : "None (no rule matches)";
        })()
      : "By rules";
    const select = h(
      "select",
      {
        class: "td-select",
        onchange: async () => {
          const v = select.value;
          await app.run("set the category", () =>
            v === "__rules"
              ? app.svc.clearManualCategory(names)
              : app.svc.assignCategory(names, v === "__none" ? [] : [v]),
          );
        },
      },
      h(
        "option",
        { value: "__rules", selected: current === "__rules" },
        ruleText,
      ),
      current === "__mixed"
        ? h(
            "option",
            { value: "__mixed", selected: true, disabled: true },
            "Mixed",
          )
        : null,
      current === "__several"
        ? h(
            "option",
            { value: "__several", selected: true, disabled: true },
            "Several (set by hand)",
          )
        : null,
      h(
        "option",
        { value: "__none", selected: current === "__none" },
        "No category (set by hand)",
      ),
      cats.map((c) =>
        h(
          "option",
          { value: c.id, selected: current === c.id },
          `${c.name} (set by hand)`,
        ),
      ),
    );
    return h(
      "label",
      { class: "td-field" },
      views.length > 1 ? `Category · ${views.length} tags` : "Category",
      select,
    );
  }

  private projectField(views: TagView[]): HTMLElement {
    const h = this.app.h;
    const app = this.app;
    const names = views.map((v) => v.name);
    const projects = app.model.projects();
    const current = new Set(names.map((n) => projectOf(n) ?? ""));
    const cur = current.size === 1 ? [...current][0] : "__mixed";
    const select = h(
      "select",
      {
        class: "td-select",
        onchange: async () => {
          let v: string | null = select.value;
          if (v === "__new") {
            v = await app.overlay.prompt({
              title: "New Project",
              label: "Top level (starts with @)",
              value: "@",
              validate: (x) =>
                !/^@[^/]+$/.test(x.trim())
                  ? "Like @SR-PrEP: starts with @, no /"
                  : null,
            });
            if (v === null) {
              this.lastSelectionKey = "";
              this.renderInspector();
              return;
            }
            v = v.trim();
          }
          const plan = app.model.planProject(names, v === "" ? null : v);
          const done = await app.applyRenames(
            v
              ? `Move ${names.length === 1 ? `“${names[0]}”` : `${names.length} tags`} into ${v}?`
              : "Take out of the Project?",
            plan.pairs,
            plan.preview,
          );
          if (done) {
            app.model.setSelection(plan.pairs.map(([, n]) => n));
          }
          this.lastSelectionKey = "";
          this.renderInspector();
        },
      },
      cur === "__mixed"
        ? h(
            "option",
            { value: "__mixed", selected: true, disabled: true },
            "Mixed",
          )
        : null,
      h("option", { value: "", selected: cur === "" }, "None (whole library)"),
      projects.map((p) => h("option", { value: p, selected: cur === p }, p)),
      h("option", { value: "__new" }, "New Project…"),
    );
    return h(
      "label",
      {
        class: "td-field",
        title:
          "A Project is the @ top level of the tag's name: moving a tag into one renames it.",
      },
      "Project",
      select,
    );
  }

  private parentField(views: TagView[]): HTMLElement {
    const h = this.app.h;
    const app = this.app;
    const names = views.map((v) => v.name);
    const parents = new Set(views.map((v) => v.parent ?? ""));
    const initial = parents.size === 1 ? [...parents][0] : "";
    const out = h("div", { class: "td-small-text" });
    const apply = h(
      "button",
      { class: "td-btn td-small", disabled: true },
      "Apply",
    );
    const input = h("input", {
      type: "text",
      class: "td-input",
      value: initial,
      placeholder: parents.size > 1 ? "Mixed" : "None",
      list: "td-parent-suggestions",
    });
    const suggestions = h(
      "datalist",
      { id: "td-parent-suggestions" },
      app.svc
        .getHierarchy({ onlyWithChildren: true })
        .flatMap((n) => [n, ...n.children.filter((c) => c.children.length)])
        .slice(0, 200)
        .map((n) => h("option", { value: n.name })),
    );
    const update = () => {
      const v = input.value.trim();
      if (v === initial && parents.size === 1) {
        apply.disabled = true;
        out.replaceChildren(
          names.length === 1
            ? h(
                "span",
                { class: "td-muted" },
                `Level ${levels(names[0])} of ${MAX_TAG_LEVELS} max`,
              )
            : "",
        );
        return;
      }
      const plan = app.model.planParent(names, v);
      apply.disabled = !plan.pairs.length || plan.preview.blocked.length > 0;
      if (plan.preview.blocked.length) {
        out.replaceChildren(
          h("span", { class: "td-error-text" }, plan.preview.blocked[0].reason),
        );
      } else if (names.length === 1 && plan.pairs.length) {
        const n = plan.pairs[0][1];
        const cut = n.lastIndexOf("/");
        out.replaceChildren(
          "→ ",
          cut > 0 ? h("span", { class: "td-path" }, n.slice(0, cut + 1)) : "",
          h("b", null, n.slice(cut + 1)),
          ` · level ${plan.levels} of ${MAX_TAG_LEVELS} max`,
        );
      } else {
        out.replaceChildren(
          `→ ${plan.pairs.length} renamed · deepest level ${plan.levels} of ${MAX_TAG_LEVELS}`,
        );
      }
    };
    const go = async () => {
      const plan = app.model.planParent(names, input.value.trim());
      const done = await app.applyRenames(
        input.value.trim()
          ? `Put under “${input.value.trim()}”?`
          : "Remove the parent?",
        plan.pairs,
        plan.preview,
      );
      if (done) app.model.setSelection(plan.pairs.map(([, n]) => n));
      this.lastSelectionKey = "";
      this.renderInspector();
    };
    input.addEventListener("input", update);
    input.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter" && !apply.disabled) void go();
    });
    apply.addEventListener("click", () => void go());
    update();
    return h(
      "div",
      { class: "td-field" },
      h("label", { class: "td-field-label" }, "Parent tag"),
      h("div", { class: "td-row-flex" }, input, apply),
      suggestions,
      out,
    );
  }

  private mergeBox(names: string[]): HTMLElement {
    const h = this.app.h;
    const app = this.app;
    const suggested = app.svc.suggestPreferredLabel(names);
    const listId = "td-merge-target";
    const input = h("input", {
      type: "text",
      class: "td-input td-strong",
      value: suggested,
      list: listId,
      "aria-label": "Tag to keep",
    });
    const info = h("div", { class: "td-small-text" });
    const btn = h(
      "button",
      { class: "td-btn td-primary" },
      `Merge ${names.length} tags`,
    );
    const update = () => {
      const label = input.value.trim();
      if (!label) {
        info.replaceChildren(
          h("span", { class: "td-error-text" }, "Enter the tag to keep"),
        );
        btn.disabled = true;
        return;
      }
      const p = app.svc.previewMerge(names, label);
      btn.disabled = p.blocked.length > 0;
      info.replaceChildren(
        p.blocked.length
          ? h(
              "span",
              { class: "td-error-text" },
              p.blocked.map((b) => `${b.tag}: ${b.reason}`).join("; "),
            )
          : `${fmt(p.itemCount)} items will carry this tag.`,
      );
    };
    input.addEventListener("input", update);
    btn.addEventListener("click", async () => {
      const label = input.value.trim();
      if (await app.merge(names, label)) {
        app.model.setSelection([label]);
        this.lastSelectionKey = "";
      }
    });
    update();
    return h(
      "div",
      { class: "td-card td-merge" },
      h("label", { class: "td-field" }, "Keep as", input),
      h(
        "datalist",
        { id: listId },
        [suggested, ...names].map((n) => h("option", { value: n })),
      ),
      info,
      btn,
    );
  }

  private async fillSimilar(
    box: HTMLElement,
    names: string[],
    token: number,
  ): Promise<void> {
    const h = this.app.h;
    const svc = this.app.svc;
    const selected = new Set(names);
    const best = new Map<string, { score: number; why: string }>();
    try {
      for (const n of names.slice(0, 3)) {
        const r = await svc.similarTo(n, 6);
        if (this.stale(token)) return;
        for (const s of r.bySpelling)
          if (
            s.similarity >= 0.75 &&
            !selected.has(s.name) &&
            (best.get(s.name)?.score ?? 0) < s.similarity
          )
            best.set(s.name, { score: s.similarity, why: "spelling" });
        for (const s of r.byMeaning)
          if (
            s.cosine >= 0.6 &&
            !selected.has(s.name) &&
            (best.get(s.name)?.score ?? 0) < s.cosine
          )
            best.set(s.name, { score: s.cosine, why: "meaning" });
      }
    } catch (e) {
      if (!this.stale(token))
        box.lastElementChild?.replaceWith(
          h("div", { class: "td-error-text" }, (e as Error).message),
        );
      return;
    }
    if (this.stale(token)) return;
    const list = [...best].sort((a, b) => b[1].score - a[1].score).slice(0, 5);
    box.lastElementChild?.replaceWith(
      list.length
        ? h(
            "div",
            { class: "td-list" },
            list.map(([name, s]) =>
              h(
                "button",
                {
                  class: "td-card td-similar-row",
                  title: "Add to the selection",
                  onclick: () => {
                    this.app.model.setSelection([...names, name]);
                    this.syncTableSelection(false);
                    this.selectionChanged();
                  },
                },
                h("span", { class: "td-grow td-break" }, name),
                h("span", { class: "td-tagkind" }, s.why),
                h("b", null, s.score.toFixed(2)),
              ),
            ),
          )
        : h("div", { class: "td-muted" }, "Nothing close."),
    );
  }

  private async fillItems(
    box: HTMLElement,
    v: TagView,
    token: number,
  ): Promise<void> {
    const h = this.app.h;
    try {
      const items = await this.app.svc.getTagItems(v.name, 30);
      if (this.stale(token)) return;
      box.lastElementChild?.replaceWith(
        items.length
          ? h(
              "ul",
              { class: "td-items" },
              items.map((it) =>
                h(
                  "li",
                  null,
                  this.app.host.showItem
                    ? h(
                        "a",
                        {
                          href: "#",
                          class: "td-link",
                          title: "Show in Zotero",
                          onclick: (e: Event) => (
                            e.preventDefault(),
                            this.app.host.showItem!(it.itemID)
                          ),
                        },
                        it.title || "(no title)",
                      )
                    : it.title || "(no title)",
                  h(
                    "span",
                    { class: "td-muted" },
                    [it.creators, it.year].filter(Boolean).length
                      ? ` · ${[it.creators, it.year].filter(Boolean).join(", ")}`
                      : "",
                  ),
                ),
              ),
              v.itemCount > items.length
                ? h(
                    "li",
                    { class: "td-muted" },
                    `… ${fmt(v.itemCount - items.length)} more`,
                  )
                : null,
            )
          : h("div", { class: "td-muted" }, "On no item."),
      );
    } catch (e) {
      if (!this.stale(token))
        box.lastElementChild?.replaceWith(
          h("div", { class: "td-error-text" }, (e as Error).message),
        );
    }
  }

  private noteField(v: TagView): HTMLElement {
    const h = this.app.h;
    const ta = h("textarea", {
      class: "td-input td-note",
      rows: "2",
      placeholder: "A note for yourself (stays on this computer)",
    });
    ta.value = v.note ?? "";
    ta.addEventListener(
      "change",
      () =>
        void this.app.run("save the note", () =>
          this.app.svc.setNote(v.name, ta.value.trim()),
        ),
    );
    return h("label", { class: "td-field td-sep" }, "Note", ta);
  }

  /** Select a tag and scroll to it, widening the filters if needed. */
  reveal(name: string): void {
    const m = this.app.model;
    if (!m.rows().some((r) => r.name === name)) {
      m.setScope({ kind: "all" });
      m.setChip("all");
      m.setText("");
      this.search.value = "";
      this.renderSidebar();
    }
    // open collapsed ancestors
    let cut = name.lastIndexOf("/");
    while (cut > 0) {
      m.collapsed.delete(name.slice(0, cut));
      cut = name.lastIndexOf("/", cut - 1);
    }
    m.setSelection([name]);
    m.invalidate();
    this.refreshTable(true);
    this.selectionChanged();
  }
}
