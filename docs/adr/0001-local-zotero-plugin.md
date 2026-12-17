# Build a local Zotero 10 plugin, not a Python app

The tool is a Zotero 10 plugin built from `windingwind/zotero-plugin-template` (TypeScript). It makes no network calls of its own: every tag change goes through Zotero's own JavaScript API and reaches zotero.org only through the user's normal Zotero sync. We chose this over a Python app, despite the project living in a Python folder, because Zotero's local API is read-only and writing to `zotero.sqlite` directly is unsupported, unsafe while Zotero is running, and breaks sync.

## Considered Options

- **Python app writing `zotero.sqlite` with Zotero closed**: rejected. It is unsupported, risks corruption, and its edits don't sync.
- **Zotero Web API**: rejected, because the tool must work locally only.
- **Python app plus a companion plugin offering a local write endpoint**: rejected. It means two codebases, and the plugin would do the real work anyway.

## Consequences

- The semantic-similarity model (`paraphrase-multilingual-MiniLM-L12-v2`) runs inside Zotero through transformers.js (ONNX/WASM). It is not bundled: the user downloads it once and points the plugin at the folder. If transformers.js cannot run inside Zotero, the fallback is a local model server on `localhost`.
- Zotero itself checks the latest GitHub release's `update.json` for plugin updates, as it does for any add-on with an update URL. The plugin still makes no network calls of its own.
