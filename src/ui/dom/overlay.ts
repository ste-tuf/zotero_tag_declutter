/**
 * Dialogs, menus and messages drawn inside the plugin window, so the whole
 * UI stays in one window (ADR 0004) and works the same in tests.
 */
import type { ChangePreview } from "../../backend/service";
import { fmt } from "../model/browserModel";
import { type Child, makeH } from "./h";

export interface MenuItem {
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}

export interface ConfirmOptions {
  title: string;
  body?: Child;
  preview?: ChangePreview;
  okLabel?: string;
  danger?: boolean;
  /** Hide Cancel (an information message). */
  noCancel?: boolean;
}

export interface PromptOptions {
  title: string;
  label: string;
  value?: string;
  okLabel?: string;
  /** Error text, or null when the value can be accepted. */
  validate?: (v: string) => string | null;
  /** Live preview under the field (e.g. a ChangePreview). */
  preview?: (v: string) => ChangePreview | null;
  suggestions?: string[];
}

export class Overlay {
  private h;
  private layer: HTMLElement;
  private menuEl: HTMLElement | null = null;

  constructor(
    private doc: Document,
    root: HTMLElement,
  ) {
    this.h = makeH(doc);
    this.layer = this.h("div", { class: "td-overlay-layer" });
    root.appendChild(this.layer);
    doc.addEventListener("mousedown", (e) => {
      if (this.menuEl && !this.menuEl.contains(e.target as Node))
        this.closeMenu();
    });
    doc.addEventListener("keydown", (e) => {
      if ((e as KeyboardEvent).key === "Escape" && this.menuEl)
        this.closeMenu();
    });
  }

  get open(): boolean {
    return !!this.layer.querySelector(".td-modal-backdrop") || !!this.menuEl;
  }

  // -------------------------------------------------------------------------

  menu(x: number, y: number, items: (MenuItem | "-")[]): void {
    this.closeMenu();
    const h = this.h;
    const el = h(
      "div",
      { class: "td-menu", role: "menu" },
      items.map((it) =>
        it === "-"
          ? h("div", { class: "td-menu-sep", role: "separator" })
          : h(
              "button",
              {
                class: `td-menu-item${it.danger ? " td-danger" : ""}`,
                role: "menuitem",
                disabled: it.disabled,
                onclick: () => {
                  this.closeMenu();
                  it.onClick();
                },
              },
              it.label,
            ),
      ),
    );
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    this.layer.appendChild(el);
    this.menuEl = el;
    // keep it inside the window
    const win = this.doc.defaultView;
    const r = el.getBoundingClientRect?.();
    if (win && r && r.width) {
      if (r.right > win.innerWidth)
        el.style.left = `${Math.max(0, win.innerWidth - r.width - 4)}px`;
      if (r.bottom > win.innerHeight)
        el.style.top = `${Math.max(0, win.innerHeight - r.height - 4)}px`;
    }
    // Focus the menu, not its first item: an item with focus is drawn as
    // highlighted, and after a right-click it would stay so wherever the
    // mouse goes. The arrow keys move to the items.
    el.tabIndex = -1;
    el.addEventListener("keydown", (ev) => {
      const e = ev as KeyboardEvent;
      const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
      if (!keys.includes(e.key)) return;
      e.preventDefault();
      const buttons = [
        ...el.querySelectorAll("button:not([disabled])"),
      ] as HTMLElement[];
      if (!buttons.length) return;
      const at = buttons.indexOf(this.doc.activeElement as HTMLElement);
      const n = buttons.length;
      const next =
        e.key === "Home"
          ? 0
          : e.key === "End"
            ? n - 1
            : e.key === "ArrowDown"
              ? (at + 1) % n
              : at < 0
                ? n - 1
                : (at - 1 + n) % n;
      buttons[next].focus();
    });
    // the mouse takes over from the keyboard: one highlighted item at a time
    el.addEventListener("mouseover", (e) => {
      const item = (e.target as Element).closest?.(".td-menu-item");
      const active = this.doc.activeElement;
      if (item && active !== item && active && el.contains(active))
        el.focus();
    });
    el.focus();
  }

  closeMenu(): void {
    this.menuEl?.remove();
    this.menuEl = null;
  }

  // -------------------------------------------------------------------------

  private modal(
    title: string,
    content: Child,
    buttons: HTMLElement[],
    onEscape: () => void,
    wide = false,
  ): { close: () => void; box: HTMLElement } {
    const h = this.h;
    const box = h(
      "div",
      {
        class: `td-modal${wide ? " td-modal-wide" : ""}`,
        role: "dialog",
        "aria-modal": "true",
        "aria-label": title,
      },
      h("div", { class: "td-modal-title" }, title),
      h("div", { class: "td-modal-body" }, content),
      h("div", { class: "td-modal-buttons" }, buttons),
    );
    const backdrop = h("div", { class: "td-modal-backdrop" }, box);
    const prev = this.doc.activeElement as HTMLElement | null;
    const keydown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onEscape();
      }
    };
    backdrop.addEventListener("keydown", keydown);
    this.layer.appendChild(backdrop);
    const first = box.querySelector(
      "input, textarea, select, button.td-primary, button",
    ) as HTMLElement | null;
    first?.focus();
    return {
      box,
      close: () => {
        backdrop.remove();
        prev?.focus?.();
      },
    };
  }

  /** The preview of a change: items touched, what is refused and why. */
  previewBlock(p: ChangePreview | null): HTMLElement {
    const h = this.h;
    if (!p) return h("div");
    return h(
      "div",
      { class: "td-preview" },
      p.blocked.length
        ? h(
            "ul",
            { class: "td-blocked" },
            p.blocked.map((b) =>
              h("li", null, b.tag ? `${b.tag}: ${b.reason}` : b.reason),
            ),
          )
        : h(
            "div",
            { class: "td-muted" },
            `${fmt(p.itemCount)} item${p.itemCount === 1 ? "" : "s"} will change. You can undo it from History.`,
          ),
      p.warnings.map((w) => h("div", { class: "td-warning-text" }, w)),
    );
  }

  confirm(o: ConfirmOptions): Promise<boolean> {
    return new Promise((resolve) => {
      const h = this.h;
      let dlg: { close: () => void };
      const done = (v: boolean) => {
        dlg.close();
        resolve(v);
      };
      const blocked = !!o.preview?.blocked.length;
      const ok = h(
        "button",
        {
          class: `td-btn ${o.danger ? "td-danger-btn" : "td-primary"}`,
          disabled: blocked,
          onclick: () => done(true),
        },
        o.okLabel ?? "OK",
      );
      const buttons = o.noCancel
        ? [ok]
        : [
            h(
              "button",
              { class: "td-btn", onclick: () => done(false) },
              "Cancel",
            ),
            ok,
          ];
      dlg = this.modal(
        o.title,
        [o.body ?? null, o.preview ? this.previewBlock(o.preview) : null],
        buttons,
        () => done(false),
      );
      if (!blocked) ok.focus();
    });
  }

  alert(title: string, body?: Child): Promise<boolean> {
    return this.confirm({ title, body, noCancel: true });
  }

  prompt(o: PromptOptions): Promise<string | null> {
    return new Promise((resolve) => {
      const h = this.h;
      let dlg: { close: () => void };
      const listId = `td-dl-${Math.random().toString(36).slice(2)}`;
      const input = h("input", {
        type: "text",
        class: "td-input",
        value: o.value ?? "",
        list: o.suggestions?.length ? listId : undefined,
        "aria-label": o.label,
      });
      const err = h("div", { class: "td-error-text" });
      const prev = h("div");
      const ok = h("button", { class: "td-btn td-primary" }, o.okLabel ?? "OK");
      const check = () => {
        const v = input.value;
        const e = o.validate?.(v) ?? null;
        err.textContent = e ?? "";
        const p = !e && o.preview ? o.preview(v) : null;
        prev.replaceChildren(p ? this.previewBlock(p) : "");
        ok.disabled = !!e || !!p?.blocked.length;
        return !ok.disabled;
      };
      const done = (v: string | null) => {
        dlg.close();
        resolve(v);
      };
      input.addEventListener("input", check);
      input.addEventListener("keydown", (e: KeyboardEvent) => {
        if (e.key === "Enter" && check()) done(input.value);
      });
      ok.addEventListener("click", () => check() && done(input.value));
      dlg = this.modal(
        o.title,
        [
          h("label", { class: "td-field" }, o.label, input),
          o.suggestions?.length
            ? h(
                "datalist",
                { id: listId },
                o.suggestions.map((s) => h("option", { value: s })),
              )
            : null,
          err,
          prev,
        ],
        [
          h("button", { class: "td-btn", onclick: () => done(null) }, "Cancel"),
          ok,
        ],
        () => done(null),
      );
      check();
      input.focus();
      input.select();
    });
  }

  choose<T>(
    title: string,
    body: Child,
    options: { label: string; value: T; primary?: boolean }[],
  ): Promise<T | null> {
    return new Promise((resolve) => {
      const h = this.h;
      let dlg: { close: () => void };
      const done = (v: T | null) => {
        dlg.close();
        resolve(v);
      };
      dlg = this.modal(
        title,
        body,
        [
          h("button", { class: "td-btn", onclick: () => done(null) }, "Cancel"),
          ...options.map((o) =>
            h(
              "button",
              {
                class: `td-btn${o.primary ? " td-primary" : ""}`,
                onclick: () => done(o.value),
              },
              o.label,
            ),
          ),
        ],
        () => done(null),
      );
    });
  }

  /** A larger dialog with custom content; resolves when closed. */
  panel(title: string, build: (close: () => void) => Child): Promise<void> {
    return new Promise((resolve) => {
      let dlg: { close: () => void } | null = null;
      const close = () => {
        dlg?.close();
        resolve();
      };
      dlg = this.modal(
        title,
        build(close),
        [this.h("button", { class: "td-btn", onclick: close }, "Close")],
        close,
        true,
      );
    });
  }

  toast(text: string, kind: "info" | "error" = "info"): void {
    const el = this.h(
      "div",
      { class: `td-toast td-toast-${kind}`, role: "status" },
      text,
    );
    this.layer.appendChild(el);
    setTimeout(() => el.remove(), kind === "error" ? 8000 : 4000);
  }
}
