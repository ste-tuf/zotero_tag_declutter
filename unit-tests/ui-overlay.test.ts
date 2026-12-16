// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { Overlay } from "../src/ui/dom/overlay";

describe("the context menu", () => {
  let overlay: Overlay;
  const items = () =>
    [...document.querySelectorAll(".td-menu-item")] as HTMLElement[];
  const key = (k: string) =>
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: k, bubbles: true }),
    );

  beforeEach(() => {
    document.body.innerHTML = "";
    overlay = new Overlay(document, document.body);
    overlay.menu(10, 10, [
      { label: "Edit category…", onClick: () => {} },
      { label: "Disabled", disabled: true, onClick: () => {} },
      "-",
      { label: "Delete", danger: true, onClick: () => {} },
    ]);
  });

  it("opens with no item focused, so no item looks highlighted", () => {
    expect(document.activeElement?.classList.contains("td-menu")).toBe(true);
  });

  it("moves through enabled items with the arrow keys", () => {
    const [edit, , del] = items();
    key("ArrowDown");
    expect(document.activeElement).toBe(edit);
    key("ArrowDown");
    expect(document.activeElement).toBe(del);
    key("ArrowDown");
    expect(document.activeElement).toBe(edit);
    key("ArrowUp");
    expect(document.activeElement).toBe(del);
  });

  it("gives up keyboard focus when the mouse moves onto another item", () => {
    const [edit, , del] = items();
    key("ArrowDown");
    expect(document.activeElement).toBe(edit);
    del.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    expect(document.activeElement?.classList.contains("td-menu")).toBe(true);
  });
});
