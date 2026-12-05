import { encodeFrontiers, type LoroDoc } from "loro-crdt";
import { keymap, type EditorView } from "@codemirror/view";
import type { Alt } from "./alternatives";

export const isRewriteKey = (event: KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) && event.shiftKey && event.key.toLowerCase() === "r";

export function rewriteKeys(run: (view: EditorView) => boolean) {
  return keymap.of([{ key: "Mod-Shift-r", run }]);
}

/**
 * What the writing model is asked about: the alternative under the cursor (or exactly selected)
 * gets more versions, any other selection becomes a new alternative.
 */
export function rewriteTarget(view: EditorView, doc: LoroDoc, alts: readonly Alt[]) {
  const { from, to, empty } = view.state.selection.main;
  const alt = alts.find((a) =>
    empty ? from >= a.from && from <= a.to : from === a.from && to === a.to,
  );
  if (alt) return { alt: alt.id };
  if (empty) return undefined;
  return {
    at: {
      base: btoa(String.fromCharCode(...encodeFrontiers(doc.frontiers()))),
      view: "full" as const,
      from,
      to,
    },
  };
}
