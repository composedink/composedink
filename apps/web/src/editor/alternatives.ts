import { keymap, type EditorView } from "@codemirror/view";
import type { altViews } from "@composedink/core";
export type Alt = ReturnType<typeof altViews>[number];
export function alternativeKeys(
  current: () => Alt[],
  run: (id: string, action: "next" | "prev" | "keep" | "ghost") => void,
) {
  const invoke = (view: EditorView, action: "next" | "prev" | "keep" | "ghost") => {
    const p = view.state.selection.main.head;
    const alt = current().find((a) => p >= a.from && p <= a.to);
    if (!alt) return false;
    run(alt.id, action);
    return true;
  };
  return keymap.of([
    { key: "Alt-ArrowUp", run: (v) => invoke(v, "prev") },
    { key: "Alt-ArrowDown", run: (v) => invoke(v, "next") },
    { key: "Mod-Enter", run: (v) => invoke(v, "keep") },
    { key: "Mod-Shift-Enter", run: (v) => invoke(v, "ghost") },
  ]);
}
