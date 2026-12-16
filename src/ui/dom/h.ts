/**
 * A tiny element builder for the plugin window. The UI is plain DOM so the
 * same code runs in Zotero's window, in a browser preview and in tests.
 */

export type Child = Node | string | number | null | undefined | false | Child[];

export type Props = Record<string, unknown> & {
  class?: string;
  style?: string;
};

/** Properties set as DOM properties rather than attributes. */
const PROPS = new Set([
  "value",
  "checked",
  "disabled",
  "selected",
  "indeterminate",
]);

export type H = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: Child[]
) => HTMLElementTagNameMap[K];

export function makeH(doc: Document): H {
  return (tag, props, ...children) => {
    const el = doc.createElement(tag);
    let value: unknown;
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === "value") {
          value = v; // after the children: a <select> needs its options first
        } else if (k.startsWith("on") && typeof v === "function") {
          el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
        } else if (PROPS.has(k)) {
          (el as unknown as Record<string, unknown>)[k] = v;
        } else if (k === "class") {
          el.className = String(v);
        } else {
          el.setAttribute(k, v === true ? "" : String(v));
        }
      }
    }
    append(doc, el, children);
    if (value !== undefined) {
      (el as unknown as { value: unknown }).value = value;
      if (tag === "input" || tag === "option")
        el.setAttribute("value", String(value));
    }
    return el;
  };
}

export function append(doc: Document, el: Node, children: Child[]): void {
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    if (Array.isArray(c)) append(doc, el, c);
    else if (typeof c === "string" || typeof c === "number")
      el.appendChild(doc.createTextNode(String(c)));
    else el.appendChild(c);
  }
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function replaceChildren(
  doc: Document,
  el: Element,
  ...children: Child[]
) {
  clear(el);
  append(doc, el, children);
}

const SVG = "http://www.w3.org/2000/svg";

const ICONS: Record<string, string[]> = {
  search: ["circle:11,11,7", "M20 20l-4-4"],
  lock: ["rect:5,11,14,10,2", "M8 11V7a4 4 0 0 1 8 0v4"],
  warn: ["M12 3 2 21h20z", "M12 10v5M12 18v.5"],
  back: ["M19 12H5M11 6l-6 6 6 6"],
  forward: ["M5 12h14M13 6l6 6-6 6"],
  tag: ["M3 12V4h8l10 10-8 8z", "circle:7.5,7.5,1.5"],
  up: ["M12 19V5M6 11l6-6 6 6"],
  down: ["M12 5v14M6 13l6 6 6-6"],
  x: ["M6 6l12 12M18 6 6 18"],
};

/** A 24-unit stroke icon from the set above. */
export function icon(
  doc: Document,
  name: keyof typeof ICONS,
  size = 14,
): Element {
  const svg = doc.createElementNS(SVG, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", `td-icon td-icon-${name}`);
  for (const part of ICONS[name]) {
    let el: Element;
    if (part.startsWith("circle:")) {
      const [cx, cy, r] = part.slice(7).split(",");
      el = doc.createElementNS(SVG, "circle");
      el.setAttribute("cx", cx);
      el.setAttribute("cy", cy);
      el.setAttribute("r", r);
    } else if (part.startsWith("rect:")) {
      const [x, y, w, hh, rx] = part.slice(5).split(",");
      el = doc.createElementNS(SVG, "rect");
      el.setAttribute("x", x);
      el.setAttribute("y", y);
      el.setAttribute("width", w);
      el.setAttribute("height", hh);
      el.setAttribute("rx", rx);
    } else {
      el = doc.createElementNS(SVG, "path");
      el.setAttribute("d", part);
    }
    svg.appendChild(el);
  }
  return svg;
}

/** Is the key event typed into a text field? (then shortcuts stay off) */
export function inTextField(e: Event): boolean {
  const t = e.target as HTMLElement | null;
  if (!t || !t.tagName) return false;
  const tag = t.tagName.toLowerCase();
  return (
    tag === "textarea" ||
    tag === "select" ||
    (tag === "input" &&
      !["checkbox", "radio", "button"].includes(
        (t as HTMLInputElement).type,
      )) ||
    t.isContentEditable
  );
}
