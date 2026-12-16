# Frontend

The Tag Declutter window (ADR 0004): **Tools › Tag Declutter…** in Zotero opens one separate window. Terms follow `GLOSSARY.md`; the backend API is in `docs/backend.md`.

- **A · Tag browser**: categories and Projects on the left, the tag table in the middle, the selected tags (or the selected category) on the right. Toolbar: search (ignores case and accents), chips _All / Unused / Likely Imported_, _Review queue_.
- **B · Edit category…**: right-click a category › _Edit category…_ (or _+ New category_). It replaces the table and right pane; the left pane stays. _Back to tags_ returns.
- **C · Review queue**: one group of Similar Tags at a time. Merge (M), Keep separate (K), Skip (S). _← Tag browser_ returns.
- **Bottom bar** on every screen: last change, _Undo_, _Full history_.

## Layout

| Path                                       | What                                                                             | Zotero globals? |
| ------------------------------------------ | -------------------------------------------------------------------------------- | --------------- |
| `src/ui/model/`                            | view-models: rows and `/` tree, browser state, review queue, category draft      | no              |
| `src/ui/dom/`                              | plain-DOM screens, dialogs, the table                                            | no              |
| `src/ui/dom/zoteroTable.ts`                | the table inside Zotero: Zotero's `virtualized-table` via the window's `require` | window only     |
| `src/ui/zotero/`                           | Tools menu item, opening the window, the Zotero `Host`                           | yes             |
| `addon/content/window.xhtml`, `window.css` | the window shell and its styles                                                  |                 |
| `preview/`                                 | the same window in a normal browser, on an in-memory library                     | no              |

`Host` (`src/ui/host.ts`) is everything the window takes from where it runs: the service, file pickers, "show item in Zotero", and which table to use.

## Rules the UI follows

- **Counts, filters, sorting and "select all" use the data, never the rendered rows** (ADR 0006). The table draws only the visible rows and a buffer.
- **Every change to Zotero tags is previewed and confirmed**: the dialog shows the items touched and anything refused (`blocked`). Then it is recorded in History.
- **Parent tag and Project are renames** (ADR 0005, GLOSSARY): moving `adherence` under `HIV/PrEP`, or into `@SR-PrEP`, renames it. Nothing is stored apart from the name.
- **A Project is the `@` top level of a name.** The left pane lists top levels for any category with _Show top level in sidebar_ (`TagCategory.showTopLevel`).
- **Category changes are plugin data**: they are saved with _Save_ in Edit category… and never touch tags.
- **Similar Tags run in the background** when the window opens. That fills the _Similar tags_ column and the queue count.

## Develop

```sh
npm test                    # includes the UI tests (unit-tests/ui-*.test.ts; ui-app runs the window in happy-dom)
npm run preview             # .scaffold/preview/index.html: open it in a browser
npm run preview:snapshots   # static HTML of six states, for screenshots
npm run build               # .scaffold/build/tag-declutter.xpi
```

Preview URL parameters: `?search=adher&select=adherence,Adherence`, `?scope=Imported`, `?edit=Imported`, `?queue=1&group=adherence`, `?menu=Imported`, `?history=1`.

## Not yet verified inside Zotero 10

The UI is tested in Node (happy-dom) and checked visually in Firefox, but not yet inside Zotero. Check:

1. **Tools › Tag Declutter…** opens the window. A second click focuses it instead of opening a second one.
2. The table is Zotero's `virtualized-table`: it has resizable columns and Zotero's row style. If `require("components/virtualized-table")` fails, the window falls back to the simple table without an error. To tell which one is in use, inspect the table: Zotero's has class `virtualized-table`.
3. Inside Zotero's table: twisties collapse rows, right-click opens the tag menu, Delete deletes the selection, and clicking a column header sorts.
4. Import/Export open Zotero's file picker. Clicking an item in the right pane selects it in the main window.
5. Dark mode follows Zotero.
6. Opening the window starts Find Similar Tags: the "Review queue" button counts groups, and the queue shows progress or the first group, never only the "Find Similar Tags" button. The Error Console shows no `ReferenceError`: the plugin runs in Zotero's sandbox, which lacks some browser globals (e.g. `AbortController`).
7. **Model…** in the queue: the Hugging Face link and the file links open in the system browser, **Copy** copies the `git clone` commands, and changing Precision changes the file they fetch.
