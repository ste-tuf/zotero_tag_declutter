/**
 * The tag table inside Zotero: Zotero's own `virtualized-table`, the
 * component of the main items list (ADR 0006), loaded through the window's
 * `require` (the window loads `chrome://zotero/content/include.js`). Same
 * approach as zotero-plugin-toolkit's VirtualizedTableHelper, with direct
 * access to the instance for selection and re-rendering.
 */
import type { TableOptions, TableView } from "./table";

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyFn = (...args: any[]) => any;

interface ZoteroTreeSelection {
  selected: Set<number>;
  focused: number;
  selectEventsSuppressed: boolean;
  clearSelection(): void;
  toggleSelect(i: number): void;
  isSelected(i: number): boolean;
}

interface ZoteroVirtualizedTable {
  selection: ZoteroTreeSelection;
  invalidate(): void;
  scrollToRow(i: number): void;
  focus?: () => void;
}

/** Can this window host Zotero's table? */
export function canUseZoteroTable(win: Window): boolean {
  try {
    const req = (win as any).require as AnyFn | undefined;
    return !!req && !!req("components/virtualized-table");
  } catch {
    return false;
  }
}

export class ZoteroTable implements TableView {
  readonly element: HTMLElement;
  private tree: ZoteroVirtualizedTable | null = null;
  private React: any;
  private root: any;
  private VirtualizedTable: any;
  private IntlProvider: any;
  private pending: number[] | null = null;
  private suppress = false;

  constructor(
    private win: Window,
    private opts: TableOptions,
  ) {
    const req = (win as any).require as AnyFn;
    this.React = req("react");
    const ReactDOM = req("react-dom");
    this.VirtualizedTable = req("components/virtualized-table");
    this.IntlProvider = req("react-intl").IntlProvider;
    this.element = win.document.createElement("div");
    this.element.className = "td-zt";
    this.element.id = opts.id;
    this.root = ReactDOM.createRoot(this.element);
    // twisty clicks on tree rows: capture, before the table selects the row
    this.element.addEventListener(
      "mousedown",
      (e: MouseEvent) => {
        const tw = (e.target as Element).closest?.(
          ".td-twisty",
        ) as HTMLElement | null;
        if (!tw) return;
        e.stopPropagation();
        e.preventDefault();
        this.opts.onToggle?.(Number(tw.dataset.index));
      },
      true,
    );
    this.render();
  }

  private columns() {
    const sort = this.opts.sortState();
    return this.opts.columns.map((c) => ({
      dataKey: c.key,
      label: c.label,
      ...(c.width
        ? { width: c.width, fixedWidth: true }
        : { flex: c.flex ?? 1 }),
      ...(c.key === sort.key ? { sortDirection: sort.dir } : {}),
    }));
  }

  private render() {
    const Zotero = (this.win as any).Zotero;
    const base = this.VirtualizedTable.makeRowRenderer(() => ({}));
    const props = {
      id: this.opts.id,
      getRowCount: () => this.opts.rowCount(),
      columns: this.columns(),
      showHeader: true,
      multiSelect: true,
      staticColumns: false,
      disableFontSizeScaling: false,
      getRowString: (i: number) => this.opts.rowString?.(i) ?? "",
      renderItem: (
        index: number,
        selection: ZoteroTreeSelection,
        oldDiv: HTMLElement | null,
        columns: { dataKey: string; hidden?: boolean }[],
      ) => {
        const div: HTMLElement = base(index, selection, oldDiv, columns);
        const cells = div.querySelectorAll(":scope > .cell");
        const visible = columns.filter((c) => !c.hidden);
        cells.forEach((cell: Element, k: number) => {
          const el = cell as HTMLElement;
          el.textContent = "";
          const key = visible[k]?.dataKey;
          if (key) {
            el.classList.add(`td-col-${key}`);
            this.opts.renderCell(index, key, el);
          }
        });
        return div;
      },
      onSelectionChange: (sel: ZoteroTreeSelection) => {
        if (this.suppress) return;
        this.opts.onSelect([...sel.selected].sort((a, b) => a - b));
      },
      onColumnSort: (columnIndex: number) => {
        const col = this.opts.columns[columnIndex];
        if (col) this.opts.onSort(col.key);
      },
      onItemContextMenu: (e: MouseEvent) => this.opts.onContextMenu(e),
      onActivate: (_e: Event, items: number[]) => {
        if (items?.length) this.opts.onActivate(items[0]);
      },
      onKeyDown: (e: KeyboardEvent) => !this.opts.onKeyDown?.(e),
      ref: (ref: ZoteroVirtualizedTable | null) => {
        this.tree = ref;
        if (ref && this.pending) {
          const p = this.pending;
          this.pending = null;
          this.setSelection(p);
        }
      },
    };
    this.root.render(
      this.React.createElement(
        this.IntlProvider,
        { locale: Zotero.locale, messages: Zotero.Intl.strings },
        this.React.createElement(this.VirtualizedTable, props),
      ),
    );
  }

  refresh(): void {
    // new columns props carry the sort arrow; React keeps the instance
    this.render();
    this.tree?.invalidate();
  }

  setSelection(indices: number[]): void {
    if (!this.tree) {
      this.pending = indices;
      return;
    }
    const sel = this.tree.selection;
    this.suppress = true;
    sel.selectEventsSuppressed = true;
    sel.clearSelection();
    for (const i of indices) sel.toggleSelect(i);
    sel.selectEventsSuppressed = false;
    this.suppress = false;
    this.tree.invalidate();
  }

  scrollToRow(index: number): void {
    this.tree?.scrollToRow(index);
  }

  focus(): void {
    (
      this.element.querySelector(".virtualized-table") as HTMLElement | null
    )?.focus();
  }

  destroy(): void {
    this.root.unmount();
    this.element.remove();
  }
}
