/**
 * The tag table is virtualised (ADR 0006): only the visible rows and a
 * buffer are in the DOM. In Zotero it is Zotero's own `virtualized-table`
 * (the items list's component, see `zoteroTable.ts`); elsewhere (browser
 * preview, tests) this small recycling list stands in with the same API.
 */
import { makeH } from "./h";

export interface TableColumn {
  key: string;
  label: string;
  /** Fixed width in px; otherwise flexible. */
  width?: number;
  flex?: number;
  align?: "end";
}

export interface TableOptions {
  id: string;
  columns: TableColumn[];
  rowCount(): number;
  /** Fill one cell (already emptied) of row `index`. */
  renderCell(index: number, key: string, cell: HTMLElement): void;
  /** Text of a row for find-as-you-type. */
  rowString?(index: number): string;
  onSelect(indices: number[]): void;
  /** Right-click on a row (selected first) or on empty space. */
  onContextMenu(e: MouseEvent): void;
  /** Enter or double-click. */
  onActivate(index: number): void;
  onSort(key: string): void;
  /** Return true when handled (the table then does nothing). */
  onKeyDown?(e: KeyboardEvent): boolean;
  /** Current sort, for the header arrow. */
  sortState(): { key: string; dir: 1 | -1 };
  /** Click on a row's twisty (tree rows). */
  onToggle?(index: number): void;
}

export interface TableView {
  readonly element: HTMLElement;
  /** Row count or row content changed. */
  refresh(): void;
  setSelection(indices: number[]): void;
  scrollToRow(index: number): void;
  focus(): void;
  destroy(): void;
}

export const ROW_HEIGHT = 28;
/** Rows drawn above and below the visible ones (~one screen, ADR 0006). */
export const BUFFER_ROWS = 25;

export class SimpleTable implements TableView {
  readonly element: HTMLElement;
  private body: HTMLElement;
  private spacer: HTMLElement;
  private header: HTMLElement;
  private pool = new Map<number, HTMLElement>();
  private selected = new Set<number>();
  private anchor = -1;
  private focused = -1;

  constructor(
    private doc: Document,
    private opts: TableOptions,
  ) {
    const h = makeH(doc);
    this.header = h("div", { class: "td-vt-header", role: "row" });
    this.spacer = h("div", { class: "td-vt-spacer" });
    this.body = h(
      "div",
      {
        class: "td-vt-body",
        tabindex: "0",
        role: "grid",
        "aria-multiselectable": "true",
        onscroll: () => this.draw(),
        onkeydown: (e: KeyboardEvent) => this.key(e),
        oncontextmenu: (e: MouseEvent) => {
          e.preventDefault();
          const i = this.rowAt(e);
          if (i >= 0 && !this.selected.has(i)) this.select([i], i);
          this.opts.onContextMenu(e);
        },
      },
      this.spacer,
    );
    this.element = h(
      "div",
      { class: "td-vt", id: opts.id },
      this.header,
      this.body,
    );
    this.drawHeader();
  }

  private gridTemplate(): string {
    return this.opts.columns
      .map((c) => (c.width ? `${c.width}px` : `minmax(0, ${c.flex ?? 1}fr)`))
      .join(" ");
  }

  private drawHeader() {
    const h = makeH(this.doc);
    const sort = this.opts.sortState();
    this.header.style.gridTemplateColumns = this.gridTemplate();
    this.header.replaceChildren(
      ...this.opts.columns.map((c) =>
        h(
          "div",
          {
            class: `td-vt-th${c.align === "end" ? " td-end" : ""}`,
            role: "columnheader",
            "data-key": c.key,
            onclick: () => this.opts.onSort(c.key),
          },
          c.label,
          sort.key === c.key ? (sort.dir === 1 ? " ▲" : " ▼") : "",
        ),
      ),
    );
  }

  private rowAt(e: MouseEvent): number {
    const row = (e.target as Element).closest?.(
      ".td-vt-row",
    ) as HTMLElement | null;
    return row ? Number(row.dataset.index) : -1;
  }

  refresh(): void {
    this.drawHeader();
    const n = this.opts.rowCount();
    for (const i of [...this.selected]) if (i >= n) this.selected.delete(i);
    this.spacer.style.height = `${n * ROW_HEIGHT}px`;
    for (const el of this.pool.values()) el.remove();
    this.pool.clear();
    this.draw();
  }

  private draw() {
    const n = this.opts.rowCount();
    const top = this.body.scrollTop;
    const height = this.body.clientHeight || 600;
    const first = Math.max(0, Math.floor(top / ROW_HEIGHT) - BUFFER_ROWS);
    const last = Math.min(
      n,
      Math.ceil((top + height) / ROW_HEIGHT) + BUFFER_ROWS,
    );
    // recycle rows that scrolled out
    const free: HTMLElement[] = [];
    for (const [i, el] of this.pool)
      if (i < first || i >= last) {
        free.push(el);
        this.pool.delete(i);
      }
    for (let i = first; i < last; i++) {
      if (this.pool.has(i)) continue;
      const el = free.pop() ?? this.newRow();
      this.fillRow(el, i);
      if (!el.parentNode) this.spacer.appendChild(el);
      this.pool.set(i, el);
    }
    for (const el of free) el.remove();
  }

  private newRow(): HTMLElement {
    const h = makeH(this.doc);
    const el = h("div", {
      class: "td-vt-row",
      role: "row",
      onmousedown: (e: MouseEvent) => {
        if (e.button !== 0) return;
        const i = Number(el.dataset.index);
        if ((e.target as Element).closest?.(".td-twisty")) {
          this.opts.onToggle?.(i);
          return;
        }
        if (e.shiftKey && this.anchor >= 0) {
          const [a, b] = [Math.min(this.anchor, i), Math.max(this.anchor, i)];
          const range = Array.from({ length: b - a + 1 }, (_, k) => a + k);
          this.select(
            e.ctrlKey || e.metaKey ? [...this.selected, ...range] : range,
            i,
            false,
          );
        } else if (e.ctrlKey || e.metaKey) {
          const s = new Set(this.selected);
          if (!s.delete(i)) s.add(i);
          this.select([...s], i);
        } else {
          this.select([i], i);
        }
        this.body.focus();
      },
      ondblclick: () => this.opts.onActivate(Number(el.dataset.index)),
    });
    el.style.gridTemplateColumns = this.gridTemplate();
    el.style.height = `${ROW_HEIGHT}px`;
    return el;
  }

  private fillRow(el: HTMLElement, i: number) {
    const h = makeH(this.doc);
    el.dataset.index = String(i);
    el.style.top = `${i * ROW_HEIGHT}px`;
    el.style.gridTemplateColumns = this.gridTemplate();
    el.classList.toggle("selected", this.selected.has(i));
    el.classList.toggle("focused", this.focused === i);
    el.setAttribute("aria-selected", String(this.selected.has(i)));
    el.replaceChildren(
      ...this.opts.columns.map((c) => {
        const cell = h("span", {
          class: `cell td-col-${c.key}${c.align === "end" ? " td-end" : ""}`,
          role: "gridcell",
        });
        this.opts.renderCell(i, c.key, cell);
        return cell;
      }),
    );
  }

  private select(indices: number[], focus: number, setAnchor = true) {
    this.selected = new Set(indices);
    this.focused = focus;
    if (setAnchor) this.anchor = focus;
    for (const [i, el] of this.pool) {
      el.classList.toggle("selected", this.selected.has(i));
      el.classList.toggle("focused", this.focused === i);
      el.setAttribute("aria-selected", String(this.selected.has(i)));
    }
    this.opts.onSelect([...this.selected].sort((a, b) => a - b));
  }

  setSelection(indices: number[]): void {
    this.selected = new Set(indices);
    for (const [i, el] of this.pool) {
      el.classList.toggle("selected", this.selected.has(i));
      el.setAttribute("aria-selected", String(this.selected.has(i)));
    }
  }

  scrollToRow(index: number): void {
    const top = index * ROW_HEIGHT;
    const h = this.body.clientHeight || 600;
    if (top < this.body.scrollTop) this.body.scrollTop = top;
    else if (top + ROW_HEIGHT > this.body.scrollTop + h)
      this.body.scrollTop = top + ROW_HEIGHT - h;
    this.draw();
  }

  focus(): void {
    this.body.focus();
  }

  private key(e: KeyboardEvent) {
    if (this.opts.onKeyDown?.(e)) return;
    const n = this.opts.rowCount();
    if (!n) return;
    const move = (to: number) => {
      to = Math.max(0, Math.min(n - 1, to));
      if (e.shiftKey && this.anchor >= 0) {
        const [a, b] = [Math.min(this.anchor, to), Math.max(this.anchor, to)];
        this.select(
          Array.from({ length: b - a + 1 }, (_, k) => a + k),
          to,
          false,
        );
      } else this.select([to], to);
      this.scrollToRow(to);
      e.preventDefault();
    };
    const page = Math.floor((this.body.clientHeight || 600) / ROW_HEIGHT);
    switch (e.key) {
      case "ArrowDown":
        return move(this.focused + 1);
      case "ArrowUp":
        return move(this.focused - 1);
      case "PageDown":
        return move(this.focused + page);
      case "PageUp":
        return move(this.focused - page);
      case "Home":
        return move(0);
      case "End":
        return move(n - 1);
      case "Enter":
        if (this.focused >= 0) this.opts.onActivate(this.focused);
        return;
      case "a":
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          this.select(
            Array.from({ length: n }, (_, k) => k),
            this.focused,
          );
        }
    }
  }

  destroy(): void {
    this.element.remove();
  }
}
