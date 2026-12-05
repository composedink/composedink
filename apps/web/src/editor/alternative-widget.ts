import { Prec, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType } from "@codemirror/view";
import { splitSentences } from "@composedink/lint/prose";
import type { Alt } from "./alternatives";
import { isRewriteKey } from "./rewrite";

export type AltAction = "next" | "prev" | "keep" | "ghost" | number;
export const setAlternatives = StateEffect.define<readonly Alt[]>();
const hover = StateEffect.define<string | null>();
const writing = StateEffect.define<boolean>();
const dismiss = StateEffect.define<boolean>();
class Bracket extends WidgetType {
  constructor(
    readonly end: boolean,
    readonly changed: boolean,
  ) {
    super();
  }
  eq(other: Bracket) {
    return this.end === other.end && this.changed === other.changed;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = `cm-alt-bracket ${this.end ? "end" : "start"}${this.changed ? " changed" : ""}`;
    el.setAttribute("aria-hidden", "true");
    return el;
  }
}
const at = (alts: readonly Alt[], pos: number) => alts.find((a) => pos >= a.from && pos <= a.to);
const canSlide = (text: string) => splitSentences(text).length <= 1 && !/\n\s*\n/.test(text);
export const sliderScope = (text: string) => (/\s/.test(text.trim()) ? "Sentence" : "Word");
export function alternativeWidget(
  run: (id: string, action: AltAction) => Promise<unknown>,
  add: (id: string, text: string) => Promise<unknown>,
  suggest: (id: string) => void,
  onCurrent: (alt: Alt | null, writing: boolean) => void,
  fail: (error: unknown) => void,
) {
  const field = StateField.define<{
    alts: readonly Alt[];
    hover: string | null;
    writing: string | null;
    dismissed: boolean;
  }>({
    create: () => ({ alts: [], hover: null, writing: null, dismissed: false }),
    update(value, tr) {
      let alts = value.alts;
      if (tr.docChanged)
        alts = alts.map((a) => ({
          ...a,
          from: tr.changes.mapPos(a.from, -1),
          to: tr.changes.mapPos(a.to, 1),
        }));
      let next = {
        ...value,
        alts,
        hover: tr.selection ? null : value.hover,
        writing: tr.selection ? null : value.writing,
        dismissed: tr.selection ? false : value.dismissed,
      };
      for (const e of tr.effects) {
        if (e.is(setAlternatives)) next.alts = e.value;
        if (e.is(hover)) {
          next.hover = e.value;
          next.dismissed = false;
        }
        if (e.is(dismiss)) next.dismissed = e.value;
        if (e.is(writing))
          next.writing = e.value
            ? ((
                next.alts.find((a) => a.id === next.hover) ??
                at(next.alts, tr.state.selection.main.head)
              )?.id ?? null)
            : null;
      }
      if (next.writing && !next.alts.some((alt) => alt.id === next.writing)) next.writing = null;
      return next;
    },
    provide: (f) =>
      EditorView.decorations.compute([f], (state) =>
        Decoration.set(
          state.field(f).alts.flatMap((a) =>
            a.to > a.from && a.to <= state.doc.length
              ? [
                  Decoration.widget({
                    widget: new Bracket(false, a.active > 0),
                    side: 1,
                  }).range(a.from),
                  Decoration.widget({
                    widget: new Bracket(true, a.active > 0),
                    side: -1,
                  }).range(a.to),
                ]
              : [],
          ),
          true,
        ),
      ),
  });
  const current = (view: EditorView) => {
    const value = view.state.field(field);
    if (!view.state.selection.main.empty || value.dismissed) return undefined;
    if (value.writing) return value.alts.find((a) => a.id === value.writing);
    return (
      value.alts.find((a) => a.id === value.hover) ?? at(value.alts, view.state.selection.main.head)
    );
  };
  let leave: ReturnType<typeof setTimeout> | undefined;
  const plugin = ViewPlugin.define((view) => {
    const dom = document.createElement("div");
    dom.className = "alt-slider";
    dom.hidden = true;
    const input = document.createElement("input");
    input.className = "version-slot";
    input.placeholder = "Write another version";
    input.setAttribute("aria-label", "Write another version");
    const position = document.createElement("span");
    position.className = "slider-position sr-only";
    const announce = document.createElement("span");
    announce.className = "sr-only";
    announce.setAttribute("aria-live", "polite");
    const rows = document.createElement("div");
    input.hidden = true;
    dom.append(position, announce, rows, input);
    view.dom.append(dom);
    let shown: Alt | undefined;
    let slot: string | null = null;
    const drafts = new Map<string, string>();
    const closeSlot = () => {
      if (view.state.field(field).writing) view.dispatch({ effects: writing.of(false) });
    };
    view.contentDOM.addEventListener("focusin", closeSlot);
    input.addEventListener("input", () => {
      if (slot) drafts.set(slot, input.value);
    });
    let signature = "";
    let busy = false;
    const report = (error: unknown) => fail(error);
    const act = (action: AltAction) => {
      if (!shown || busy) return;
      busy = true;
      void run(shown.id, action)
        .catch(report)
        .finally(() => {
          busy = false;
        });
    };
    dom.addEventListener("keydown", (event) => {
      const id = slot ?? shown?.id;
      if (!isRewriteKey(event) || !id) return;
      event.preventDefault();
      suggest(id);
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        if (slot) drafts.delete(slot);
        closeSlot();
      }
      if (event.key !== "Enter" || !input.value.trim() || !slot || busy || event.isComposing)
        return;
      event.preventDefault();
      const id = slot;
      busy = true;
      input.readOnly = true;
      void add(id, input.value)
        .then(() => {
          drafts.delete(id);
          if (view.state.field(field).writing === id) closeSlot();
        }, report)
        .finally(() => {
          busy = false;
          input.readOnly = false;
        });
    });
    dom.addEventListener("keydown", (event) => {
      if (event.target === input) return;
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        act(event.key === "ArrowUp" ? "prev" : "next");
      } else if (event.key === "Escape") {
        event.preventDefault();
        view.focus();
      }
    });
    dom.addEventListener("mouseenter", () => clearTimeout(leave));
    dom.addEventListener("mouseleave", () => schedule(view));
    function measure() {
      view.requestMeasure({
        key: dom,
        read() {
          const alt = current(view);
          if (!alt || alt.to > view.state.doc.length) return null;
          const text = view.state.sliceDoc(alt.from, alt.to);
          if (!canSlide(text)) return null;
          const edge = view.coordsAtPos(alt.from, 1),
            first = view.coordsAtPos(Math.min(alt.to, alt.from + 1), -1),
            last = view.coordsAtPos(Math.max(alt.from, alt.to - 1), 1);
          if (!edge || !first || !last) return null;
          const origin = view.dom.getBoundingClientRect(),
            content = view.contentDOM.getBoundingClientRect();
          const node = view.domAtPos(Math.min(alt.to, alt.from + 1)).node;
          const element = node instanceof Element ? node : node.parentElement;
          if (!element) return null;
          const style = getComputedStyle(element);
          const lh = parseFloat(style.lineHeight) || view.defaultLineHeight;
          const pad = Math.max(0, (lh - first.bottom + first.top) / 2);
          const gap = last.bottom - first.top + pad * 2;
          const context = document.createElement("canvas").getContext("2d");
          if (!context) return null;
          context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          const texts = alt.versions.map((v, i) => (i === alt.active ? text : (v.text ?? "")));
          const width = Math.min(
            Math.max(140, ...texts.map((t) => context.measureText(t).width + 24)),
            content.right - edge.left + 22,
          );
          return {
            alt,
            text,
            texts,
            lh,
            gap,
            width,
            left: edge.left - origin.left - 10,
            top: first.top - origin.top - pad - alt.active * lh - 1,
            font: `${style.fontStyle} ${style.fontWeight} ${style.fontSize}/${lh}px ${style.fontFamily}`,
            writing: Boolean(view.state.field(field).writing),
          };
        },
        write(layout) {
          const authoring = layout?.writing ? layout.alt.id : null;
          const opening = !!authoring && slot !== authoring;
          if (authoring !== slot) {
            const focused = view.dom.ownerDocument.activeElement === input;
            slot = authoring;
            input.value = slot ? (drafts.get(slot) ?? "") : "";
            input.hidden = !slot;
            if (!slot && focused && !view.state.field(field).writing) view.focus();
          }
          if (!layout) {
            if (!dom.hidden) onCurrent(null, false);
            dom.hidden = true;
            shown = undefined;
            signature = "";
            return;
          }
          const { alt, texts, lh, gap } = layout;
          const key = JSON.stringify([
            alt,
            layout.text,
            layout.writing,
            layout.gap,
            layout.lh,
            layout.font,
          ]);
          if (key !== signature) {
            const previous = shown;
            const focused = document.activeElement;
            const focusIndex =
              focused instanceof HTMLElement && dom.contains(focused)
                ? focused.dataset.version
                : undefined;
            shown = alt;
            signature = key;
            dom.dataset.alt = alt.id;
            const before = document.createElement("div"),
              after = document.createElement("div"),
              now = document.createElement("div");
            before.className = "slider-glass slider-before";
            after.className = "slider-glass slider-after";
            now.className = "slider-current";
            now.style.height = `${gap}px`;
            const list = document.createElement("div");
            list.className = "slider-stack";
            list.setAttribute("role", "listbox");
            list.setAttribute("aria-label", "Alternative versions");
            texts.forEach((text, i) => {
              const row = document.createElement("button");
              row.type = "button";
              row.className = "version-row";
              row.dataset.version = String(i);
              row.setAttribute("role", "option");
              row.setAttribute("aria-selected", String(i === alt.active));
              row.setAttribute("aria-label", text || "Empty version");
              row.style.height = `${i === alt.active ? gap : lh}px`;
              if (i !== alt.active) row.textContent = text || "\u00a0";
              row.addEventListener("click", () => act(i));
              list.append(row);
            });
            before.style.height = `${alt.active * lh}px`;
            after.style.top = `${alt.active * lh + gap}px`;
            rows.replaceChildren(before, now, after, list);
            if (layout.writing) input.style.height = `${lh}px`;
            now.style.top = `${alt.active * lh}px`;
            if (
              previous?.id === alt.id &&
              previous.active !== alt.active &&
              !matchMedia("(prefers-reduced-motion: reduce)").matches
            ) {
              for (const row of list.querySelectorAll<HTMLElement>(
                ".version-row:not([aria-selected=true])",
              ))
                row.animate(
                  [
                    { transform: `translateY(${Math.sign(alt.active - previous.active) * lh}px)` },
                    { transform: "translateY(0)" },
                  ],
                  { duration: 200, easing: "cubic-bezier(.2,.8,.2,1)" },
                );
            }
            position.textContent = `${alt.active + 1} / ${alt.count}`;
            announce.textContent = `Version ${alt.active + 1} of ${alt.count}: ${layout.text}`;
            onCurrent(alt, layout.writing);
            if (focusIndex !== undefined)
              dom.querySelector<HTMLElement>(`[data-version="${focusIndex}"]`)?.focus();
          }
          dom.hidden = false;
          Object.assign(dom.style, {
            left: `${layout.left}px`,
            top: `${layout.top}px`,
            width: `${layout.width}px`,
            font: layout.font,
            lineHeight: `${lh}px`,
          });
          if (opening && view.hasFocus) input.focus();
        },
      });
    }
    const resize = new ResizeObserver(measure);
    resize.observe(view.contentDOM);
    window.addEventListener("scroll", measure, true);
    measure();
    return {
      update() {
        for (const id of drafts.keys())
          if (!view.state.field(field).alts.some((alt) => alt.id === id)) drafts.delete(id);
        measure();
      },
      destroy() {
        view.contentDOM.removeEventListener("focusin", closeSlot);
        resize.disconnect();
        window.removeEventListener("scroll", measure, true);
        clearTimeout(leave);
        dom.remove();
      },
    };
  });
  function schedule(view: EditorView) {
    clearTimeout(leave);
    leave = setTimeout(() => {
      if (
        view.state.field(field).hover !== null &&
        !view.dom.querySelector(".alt-slider:focus-within")
      )
        view.dispatch({ effects: hover.of(null) });
    }, 400);
  }
  return [
    field,
    plugin,
    Prec.highest(
      keymap.of([
        {
          key: "Escape",
          run(view) {
            if (!current(view)) return false;
            view.dispatch({ effects: dismiss.of(true) });
            return true;
          },
        },
        {
          key: "Tab",
          run(view) {
            const alt = current(view);
            if (
              !alt ||
              !canSlide(view.state.sliceDoc(alt.from, alt.to)) ||
              view.dom.closest(".zen") ||
              view.state.field(field).writing
            )
              return false;
            view.dispatch({ effects: writing.of(true) });
            return true;
          },
        },
      ]),
    ),
    EditorView.domEventHandlers({
      mousemove(event, view) {
        if (event.target instanceof Element && event.target.closest(".alt-slider")) return false;
        const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
        const alt = pos === null ? undefined : at(view.state.field(field).alts, pos);
        if (alt) {
          clearTimeout(leave);
          if (view.state.field(field).hover !== alt.id || view.state.field(field).dismissed)
            view.dispatch({ effects: hover.of(alt.id) });
        } else if (view.state.field(field).hover !== null) schedule(view);
        return false;
      },
      mouseleave(_event, view) {
        schedule(view);
        return false;
      },
    }),
  ];
}

export const writeAnotherVersion = (view: EditorView) => {
  view.focus();
  view.dispatch({ effects: writing.of(true) });
};
