import { StateField } from "@codemirror/state";
import { EditorView, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import { describe } from "../Notice";

export type SelectionAction = "suggest" | "dim" | "comment" | "ask";
export function selectionBar(
  act: (action: SelectionAction, view: EditorView) => void,
  propose: (view: EditorView, text: string) => Promise<unknown>,
) {
  const field = StateField.define<Tooltip | null>({
    create: () => null,
    update(previous, tr) {
      const selection = tr.state.selection.main;
      if (selection.empty) return null;
      if (previous?.pos === selection.head && !tr.docChanged) return previous;
      return {
        pos: selection.head,
        above: false,
        strictSide: true,
        create(view) {
          const dom = document.createElement("div");
          dom.className = "selection-bar";
          dom.setAttribute("role", "toolbar");
          dom.setAttribute("aria-label", "Selection actions");
          const actions = document.createElement("div");
          actions.className = "selection-actions";
          const input = document.createElement("input");
          input.placeholder = "Write an alternative";
          input.setAttribute("aria-label", "Alternative text");
          const form = document.createElement("form");
          form.hidden = true;
          const add = document.createElement("button");
          add.type = "submit";
          add.textContent = "Add version";
          const error = document.createElement("div");
          error.setAttribute("role", "alert");
          error.className = "notice";
          error.hidden = true;
          form.append(input, add);
          for (const [label, action] of [
            ["Write an alternative", "write"],
            ["Suggest", "suggest"],
            ["Dim", "dim"],
            ["Comment", "comment"],
            ["Ask", "ask"],
          ] as const) {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = label;
            const shortcut = action === "suggest" ? "⌘⇧R" : action === "dim" ? "⌘." : undefined;
            if (shortcut) {
              const keys = document.createElement("kbd");
              keys.textContent = shortcut;
              keys.setAttribute("aria-hidden", "true");
              button.append(keys);
              button.setAttribute(
                "aria-keyshortcuts",
                action === "suggest" ? "Meta+Shift+R" : "Meta+.",
              );
            }
            button.addEventListener("click", () => {
              if (action === "write") {
                form.hidden = false;
                input.focus();
              } else act(action, view);
            });
            actions.append(button);
          }
          form.addEventListener("submit", (event) => {
            event.preventDefault();
            if (!input.value.trim() || add.disabled) return;
            add.disabled = true;
            error.hidden = true;
            void propose(view, input.value)
              .then(
                () => {
                  view.dispatch({ selection: { anchor: view.state.selection.main.to } });
                  view.focus();
                },
                (e) => {
                  const notice = describe(e);
                  error.textContent = [notice.title, notice.detail].filter(Boolean).join(" ");
                  error.hidden = false;
                },
              )
              .finally(() => {
                add.disabled = false;
              });
          });
          dom.addEventListener("keydown", (event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            if (!form.hidden) {
              form.hidden = true;
              actions.querySelector("button")?.focus();
            } else {
              view.dispatch({ selection: { anchor: view.state.selection.main.head } });
              view.focus();
            }
          });
          dom.append(actions, form, error);
          return { dom };
        },
      };
    },
    provide: (f) => showTooltip.from(f),
  });
  return [
    field,
    keymap.of([
      {
        key: "Escape",
        run(view) {
          if (view.state.selection.main.empty) return false;
          view.dispatch({ selection: { anchor: view.state.selection.main.head } });
          return true;
        },
      },
    ]),
  ];
}
