import { Prec, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, ViewPlugin } from "@codemirror/view";

type ReviewRange = { from: number; to: number };
export const setReviewNote = StateEffect.define<ReviewRange | null>();
const reviewRange = StateField.define<ReviewRange | null>({
  create: () => null,
  update(range, tr) {
    if (range && tr.docChanged) {
      const from = tr.changes.mapPos(range.from, 1);
      const to = tr.changes.mapPos(range.to, -1);
      range = from < to ? { from, to } : null;
    }
    for (const effect of tr.effects) {
      if (!effect.is(setReviewNote)) continue;
      const note = effect.value;
      range =
        note && note.from >= 0 && note.to > note.from && note.to <= tr.newDoc.length ? note : null;
    }
    return range;
  },
  provide: (field) =>
    EditorView.decorations.compute([field], (state) => {
      const note = state.field(field);
      return note
        ? Decoration.set([
            Decoration.mark({ class: "cm-review-current" }).range(note.from, note.to),
          ])
        : Decoration.none;
    }),
});

export function reviewCard(onMount: (card: HTMLElement | null) => void) {
  const overlay = ViewPlugin.define((view) => {
    const card = document.createElement("div");
    card.className = "review-card";
    card.setAttribute("role", "toolbar");
    card.setAttribute("aria-label", "Review note");
    card.inert = true;
    view.dom.append(card);
    onMount(card);

    function measure() {
      view.requestMeasure({
        key: card,
        read() {
          const note = view.state.field(reviewRange);
          if (!note || !view.state.selection.main.empty) return null;
          const start = view.coordsAtPos(note.from, 1);
          const end = view.coordsAtPos(note.to, -1);
          if (!end || end.bottom <= 0 || end.top >= innerHeight - 46) return null;
          const column = view.contentDOM.getBoundingClientRect();
          const origin = view.dom.getBoundingClientRect();
          // A long range can start outside CodeMirror's rendered viewport.
          const left = Math.max(
            column.left,
            Math.min(start?.left ?? column.left, column.right - card.offsetWidth),
          );
          return { left: left - origin.left, top: end.bottom - origin.top + 5 };
        },
        write(position) {
          if (!position && card.contains(card.ownerDocument.activeElement))
            view.dom
              .closest(".reviewing")
              ?.querySelector<HTMLButtonElement>("[data-review-done]")
              ?.focus({ preventScroll: true });
          card.inert = !position;
          if (!position) return;
          card.style.left = `${position.left}px`;
          card.style.top = `${position.top}px`;
        },
      });
    }
    const resize = new ResizeObserver(measure);
    resize.observe(view.contentDOM);
    resize.observe(card);
    window.addEventListener("scroll", measure, true);
    measure();
    return {
      card,
      update: measure,
      destroy() {
        resize.disconnect();
        window.removeEventListener("scroll", measure, true);
        card.remove();
        onMount(null);
      },
    };
  });
  return [
    reviewRange,
    overlay,
    Prec.highest(
      keymap.of([
        {
          key: "Tab",
          run(view) {
            if (!view.state.selection.main.empty) return false;
            const review = view.dom.closest(".reviewing");
            if (!review) return false;
            const card = view.plugin(overlay)?.card;
            const action = card?.inert
              ? review.querySelector<HTMLButtonElement>(".writing-line button")
              : card?.querySelector<HTMLButtonElement>("button");
            action?.focus();
            return !!action;
          },
        },
      ]),
    ),
  ];
}
