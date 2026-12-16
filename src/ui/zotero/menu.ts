/** Tools › Tag Declutter… in each Zotero main window. */
import { getString } from "../../utils/locale";
import { openTagDeclutterWindow } from "./openWindow";

const ID = "tagdeclutter-menu-open";

export function addMenuItem(win: Window): void {
  const doc = win.document;
  const popup = doc.getElementById("menu_ToolsPopup");
  if (!popup || doc.getElementById(ID)) return;
  const item = (
    doc as Document & { createXULElement(tag: string): Element }
  ).createXULElement("menuitem");
  item.id = ID;
  item.setAttribute("label", getString("menuitem-open"));
  item.addEventListener("command", () => openTagDeclutterWindow());
  popup.appendChild(item);
}

export function removeMenuItem(win: Window): void {
  win.document.getElementById(ID)?.remove();
}
