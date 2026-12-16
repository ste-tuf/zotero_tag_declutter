# Backend

The plugin's logic, with no UI. The UI (built separately) talks to one object:

```ts
const api = addon.api!;          // inside the plugin
const api = Zotero.TagDeclutter.api; // from Tools > Developer > Run JavaScript
const svc = api.service;         // TagDeclutterService
```

`addon.api` is set in `hooks.onStartup` before `addon.data.initialized` becomes true. Terms (Tag Category, Merge, Preferred Label…) follow `GLOSSARY.md`.

## Layout

| Path | What | Zotero globals? |
|---|---|---|
| `src/backend/model/` | types, default data, import validation | no |
| `src/backend/logic/` | text helpers, categories and rules, hierarchy, History diffs | no |
| `src/backend/similarity/` | spelling, co-occurrence, meaning signals; grouping; vector cache | no |
| `src/backend/service.ts` | `TagDeclutterService`: the API below | no |
| `src/backend/ports.ts` | interfaces to Zotero, storage, embedder | no |
| `src/backend/testing/memory.ts` | in-memory Library, storage, toy embedder | no |
| `src/backend/zotero/` | real adapters, notifier, embedders, `Backend` factory | yes |
| `src/embedding/worker.ts` | transformers.js worker (separate bundle) | worker |
| `unit-tests/` | vitest, Node only: `npm test` | |
| `test/` | mocha inside Zotero: `npm run test:zotero` | |

Everything under `src/backend` except `zotero/` runs in Node. The UI can be developed against `new TagDeclutterService(new MemoryLibrary().addItem(…), new MemoryStorage())`.

## Rules the backend enforces

- **Writes go through Zotero's API** (`Zotero.Tags.rename`, `Zotero.Tags.removeFromLibrary`, `item.addTag/removeTag` + `item.save()`), so they sync. Reads use read-only SQL for speed.
- **Protected Category**: `merge` and `deleteTags` throw `ProtectedTagError` if any tag (source or target) is in a protected category. `rename` is allowed. Protected tags are never returned by `findSimilar`/`similarTo`.
- **Manual beats rules** for category, project and parent.
- **`/` is hierarchy only in prefixed tags** (`#HIV/PrEP` → parent `#HIV`); unprefixed `/` are MeSH qualifiers.
- **History**: every change to Zotero tags is one entry with an item-level diff. Undo removes exactly what was added and restores what was removed (including Zotero's automatic flag), plus the plugin data it changed. If a write fails halfway, what did happen is still recorded and undoable.
- Changes run one at a time (queued).

## API (`api.service`)

### Reading

| Method | Returns |
|---|---|
| `getTags(query?: TagQuery)` | `TagView[]`. Query: `text`, `categoryId` (`null` = uncategorised), `projectId` (`null` = whole Library), `likelyImported`, `minItems`, `sort: "name" \| "count"` |
| `getTag(name)` | `TagView \| undefined` |
| `getStats()` | `{ tags, byCategory: {id: n}, uncategorised, likelyImportedOutsideImported, unused }` |
| `getHierarchy({ onlyWithChildren? })` | `HierarchyNode[]` (`exists: false` for path segments that are not tags) |
| `getTagItems(name, limit=500)` | `Promise<ItemSummary[]>` (title, creators, year, type) |
| `getCooccurring(name, limit=20)` | `{ tag, shared }[]` |
| `getCategories()`, `getRules()`, `getProjects()`, `getSynonyms()`, `getSettings()` | copies of plugin data |
| `getCollections()` | `Promise<{ key, name, parentKey }[]>` |
| `getCollectionTags(key, recursive=true)` | tags used in a collection, to build a Project |
| `refresh()` | re-read Zotero (the notifier already does this after outside changes) |

`TagView`:

```ts
{ name, itemCount, zoteroTypes: (0|1)[],
  categoryId, categorySource: "manual"|"rule"|null, categoryRuleId?,
  projectId, projectSource: "manual"|"prefix"|null,
  parent, parentSource: "manual"|"path"|null,
  protected, likelyImportedReasons: string[], synonymOf?, note? }
```

`likelyImportedReasons` non-empty = show the "likely Imported" warning (connecting words, `X, Y` inverted heading, `/qualifier`, 5+ words). It assigns nothing unless the user enables the rule `rule-imported-heuristic`.

### Categories, rules, projects, hierarchy (plugin data only, not in History)

- `createCategory({ name, color?, prefix?, protected, description? })`: a prefix also creates a prefix rule at the top.
- `updateCategory(id, patch)`, `deleteCategory(id)`, `reorderCategories(ids)`
- `createRule({ categoryId, kind, pattern, caseSensitive, enabled })`: kinds are `prefix | suffix | contains | exact | regex | zoteroAutomatic | likelyImported`. Rules are tried in list order and the first match wins. Invalid regex throws.
- `updateRule`, `deleteRule`, `reorderRules(ids)`
- `previewRule(rule)` → `{ matches, wouldChange }`: use it for a live preview while editing.
- `assignCategory(tags, categoryId | null)` (manual; `null` = "no category"), `clearManualCategory(tags)`
- `createProject({ name, collectionKey?, prefix?, color?, description? })`, `updateProject`, `deleteProject`
- `assignProject(tags, projectId | null)`, `clearManualProject(tags)`
- `setParent(tag, parent | null | undefined)`: `undefined` returns to the `/` path. Throws on loops.
- `setNote(tag, note)`, `removeSynonym(label, former)`, `updateSettings(patch)`

### Changes to Zotero tags (recorded in History)

Each has a synchronous `preview…` returning `{ itemCount, blocked: {tag, reason}[], warnings }`; show it in the confirmation dialog.

| Change | Preview | Notes |
|---|---|---|
| `merge(sources, label)` | `previewMerge` | label may be new or one of the sources; former names become Synonyms; children re-parented |
| `rename(old, new)` | `previewRename` | refuses an existing name ("use Merge"); moves metadata |
| `renameMany([[old, new], …])` | `previewRenameMany` | one History entry; chains ordered automatically |
| `applyCategoryPrefix(tags, categoryId)` | (via `previewRenameMany`) | `HIV` → `#HIV` |
| `deleteTags(tags)` | `previewDelete` | |

Helpers: `suggestPreferredLabel(tags)` (Title Case of the most-used spelling), `titleCase(tag)`.

All return `Promise<HistoryEntry>`.

### History

- `getHistory()`: newest first, `{ id, at, kind, summary, tags, itemCount, undoneAt?, undoneBy?, undoOf? }`
- `getHistoryEntry(id)`: full entry with diffs
- `previewUndo(id)` → `{ conflicts, laterEntries, itemCount }`
- `undo(id, { force? })`: throws `UndoConflictError` (`.conflicts`, `.laterEntries`) when tags changed since. Ask the user, then retry with `force: true`. An undo is itself an entry and cannot be undone.

### Similar Tags

```ts
const ac = new AbortController();
const groups = await svc.findSimilar(
  { signals: { spelling: true, meaning: true, cooccurrence: true },
    categoryIds: [null],           // optional scope; also tags, projectId
    meaningScope: "non-imported",  // default; "all" includes the Imported category
    minScore: 0.7, maxGroupSize: 8 },
  { signal: ac.signal, onProgress: (phase, done, total) => … },
);
// SimilarGroup: { id, tags, pairs: ScoredPair[], score, suggestedLabel }
// ScoredPair: { a, b, score, reasons: string[], synonym?, spelling?, meaning?, cooccurrence? }
```

- Then call `merge(group.tags, label)`, or `dismissSimilar(a, b)` / `dismissGroup(tags)` ("not the same"); `clearDismissed()` resets.
- `similarTo(tag, k=10)` → `{ bySpelling, byMeaning }`, for a tag's detail pane.
- Meaning is skipped silently when no embedder is configured.
- Timing on a Library-sized test (11k tags, 10k items, ~25 tags each): spelling + co-occurrence ≈ 4 s; meaning ≈ 7 s once vectors are cached. Embedding the tags with the real model the first time costs more; vectors are cached on disk per model.

### Embedding model (on `api`, not `api.service`)

- `api.getEmbeddingConfig()` → `{ backend: "none"|"transformers"|"http", modelDir, modelId, dtype, serverURL }`
- `api.checkModelDir(dir, dtype)` → `{ ok, missing }`
- `api.configureEmbedding(patch)`: validates, saves prefs, switches the embedder. The model loads lazily.
- `svc.testEmbedder()` → `{ ms, dimension, cosines }`: loads the model and embeds 3 test texts (button "Test model").
- `svc.getEmbeddingStatus()` → `{ available, modelId, cachedVectors, lastError }`

Model folder (download once, e.g. from `Xenova/paraphrase-multilingual-MiniLM-L12-v2`): `config.json`, `tokenizer.json`, `tokenizer_config.json`, `onnx/model_quantized.onnx` (for `dtype: "q8"`).

Fallback (ADR 0001): `python tools/embed_server.py --model <folder>` then `configureEmbedding({ backend: "http" })`. Only `localhost` URLs are accepted.

### Events

```ts
const off = svc.onChange((kind) => …); // "library" | "data" | "history" | "embedding"
```

Re-query what you show; call `off()` when the window closes.

### Data files

`<Zotero data directory>/tag-declutter/`: `data.json` (+ `.bak`), `history.json`, `embeddings-<model>.bin`. Not synced (ADR 0002).

- `svc.exportData()` → JSON string; `svc.importData(text, "merge" | "replace")`
- `svc.resetData()`: back to defaults, after saving a copy
- `api.startupError`: set if `data.json` was unreadable. Defaults were loaded and the file kept as `data.json.broken-<time>`: tell the user.

## Build and test

```sh
npm install --ignore-scripts   # skip onnxruntime-node's download; not used
npm test                       # unit tests (Node)
npm run build                  # .scaffold/build/tag-declutter.xpi
npm start                      # dev Zotero with hot reload (needs .env, see .env.example)
npm run test:zotero            # mocha tests inside Zotero
```

## Not yet verified inside Zotero

The unit tests and a Node run of the built worker bundle pass: model load ≈2 s, 8 tags embedded in 66 ms, cosine "HIV infection"/"infection à VIH" 0.97, no network requests. Inside Zotero 10, check:

1. `new ChromeWorker(url, { type: "module" })` loads `embedder-worker.mjs` (run `await Zotero.TagDeclutter.api.service.testEmbedder()` after configuring). If module workers are refused, use the HTTP fallback.
2. `test/backend.test.ts` (merge + undo through real items) passes with `npm run test:zotero`.
