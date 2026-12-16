/**
 * Opens the Tag Declutter window (one at a time) and connects it to the
 * backend through a Host. Needs Zotero globals: not unit-tested.
 */
import { config } from "../../../package.json";
import { App } from "../dom/app";
import { canUseZoteroTable, ZoteroTable } from "../dom/zoteroTable";
import type { Host } from "../host";

const WINDOW_URL = `chrome://${config.addonRef}/content/window.xhtml`;
const WINDOW_NAME = "tagdeclutter-main";

let current: { win: Window; app: App | null } | null = null;

export function openTagDeclutterWindow(): void {
  if (current && !current.win.closed) {
    current.win.focus();
    return;
  }
  const main = Zotero.getMainWindow();
  const win = main.openDialog(
    WINDOW_URL,
    WINDOW_NAME,
    "chrome,centerscreen,resizable,dialog=no,width=1280,height=800",
  ) as Window;
  const entry: { win: Window; app: App | null } = { win, app: null };
  current = entry;
  win.addEventListener(
    "load",
    () => {
      try {
        const root = win.document.getElementById(
          "td-root",
        ) as HTMLElement | null;
        if (!root) throw new Error("td-root missing from window.xhtml");
        const api = addon.api;
        if (!api) throw new Error("Tag Declutter has not finished loading");
        win.document.title = "Tag Declutter — My Library";
        entry.app = new App(zoteroHost(win), root);
      } catch (e) {
        Zotero.logError(e as Error);
        win.alert(`Tag Declutter could not open: ${(e as Error).message}`);
        win.close();
      }
    },
    { once: true },
  );
  win.addEventListener("unload", () => {
    entry.app?.dispose();
    entry.app = null;
    if (current === entry) current = null;
  });
}

export function closeTagDeclutterWindow(): void {
  if (current && !current.win.closed) current.win.close();
  current = null;
}

function zoteroHost(win: Window): Host {
  const api = addon.api!;
  return {
    service: api.service,
    libraryName: "My Library",
    startupError: api.startupError,
    embedding: {
      getConfig: () => api.getEmbeddingConfig(),
      configure: (patch) => api.configureEmbedding(patch),
      checkModelDir: (dir, dtype) => api.checkModelDir(dir, dtype),
    },
    async saveText(name, text) {
      const path = await new ztoolkit.FilePicker(
        "Export Tag Declutter settings",
        "save",
        [["JSON", "*.json"]],
        name,
        win,
      ).open();
      if (!path) return false;
      await Zotero.File.putContentsAsync(path, text);
      return true;
    },
    async openText() {
      const path = await new ztoolkit.FilePicker(
        "Import Tag Declutter settings",
        "open",
        [["JSON", "*.json"]],
        undefined,
        win,
      ).open();
      if (!path) return null;
      return (await Zotero.File.getContentsAsync(path)) as string;
    },
    async pickFolder() {
      const path = await new ztoolkit.FilePicker(
        "Choose the model folder",
        "folder",
        undefined,
        undefined,
        win,
      ).open();
      return path || null;
    },
    openURL(url) {
      Zotero.launchURL(url);
    },
    copyText(text) {
      Zotero.Utilities.Internal.copyTextToClipboard(text);
    },
    showItem(itemID) {
      const pane = Zotero.getActiveZoteroPane();
      if (!pane) return;
      void pane.selectItem(itemID);
      Zotero.getMainWindow().focus();
    },
    createTable(opts) {
      return canUseZoteroTable(win) ? new ZoteroTable(win, opts) : null;
    },
  };
}
