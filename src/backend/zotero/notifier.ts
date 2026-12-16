/**
 * Watch Zotero for tag changes made elsewhere (tag selector, sync, other
 * plugins) and call `onChange` once things settle. Our own changes trigger
 * it too; the service refreshes anyway, so one extra debounced read is fine.
 */
export function watchLibrary(onChange: () => void, delayMs = 800): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const observer = {
    notify(event: string, type: string) {
      // item edits other than these do not change tags or counts
      if (
        type === "item" &&
        !["add", "trash", "delete", "refresh"].includes(event)
      )
        return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        onChange();
      }, delayMs);
    },
  };
  const id = Zotero.Notifier.registerObserver(
    observer,
    ["item-tag", "tag", "item", "setting"],
    "tagDeclutter",
  );
  return () => {
    if (timer) clearTimeout(timer);
    Zotero.Notifier.unregisterObserver(id);
  };
}
