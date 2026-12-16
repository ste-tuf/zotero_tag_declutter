import { Backend } from "./backend/zotero/createBackend";
import { addMenuItem, removeMenuItem } from "./ui/zotero/menu";
import { closeTagDeclutterWindow } from "./ui/zotero/openWindow";
import { initLocale } from "./utils/locale";
import { createZToolkit } from "./utils/ztoolkit";

async function onStartup() {
  await Promise.all([
    Zotero.initializationPromise,
    Zotero.unlockPromise,
    Zotero.uiReadyPromise,
  ]);

  initLocale();

  const backend = new Backend();
  addon.api = backend;
  await backend.start();

  await Promise.all(
    Zotero.getMainWindows().map((win) => onMainWindowLoad(win)),
  );

  // Mark initialized as true to confirm plugin loading status
  // outside of the plugin (e.g. scaffold testing process)
  addon.data.initialized = true;
}

async function onMainWindowLoad(win: _ZoteroTypes.MainWindow): Promise<void> {
  // Create ztoolkit for every window
  addon.data.ztoolkit = createZToolkit();
  addMenuItem(win);
}

async function onMainWindowUnload(win: Window): Promise<void> {
  removeMenuItem(win);
  ztoolkit.unregisterAll();
}

function onShutdown(): void {
  closeTagDeclutterWindow();
  for (const win of Zotero.getMainWindows()) removeMenuItem(win);
  ztoolkit.unregisterAll();
  void addon.api?.dispose();
  addon.api = null;
  // Remove addon object
  addon.data.alive = false;
  // @ts-expect-error - Plugin instance is not typed
  delete Zotero[addon.data.config.addonInstance];
}

// Keep hooks as dispatchers only; real work lives in src/backend (and the UI modules).
export default {
  onStartup,
  onShutdown,
  onMainWindowLoad,
  onMainWindowUnload,
};
