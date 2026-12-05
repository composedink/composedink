import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Diagnostic } from "@composedink/lint";
import { groupDiagnostics, ruleLabel } from "./FeedbackList";

export function ReviewLine({
  diagnostics,
  card,
  checking,
  onCurrent,
  onDismiss,
  onDim,
  onPropose,
  onDone,
}: {
  diagnostics: readonly Diagnostic[];
  card: HTMLElement | null;
  checking: boolean;
  onCurrent: (d: Diagnostic | null, focusNext?: boolean) => void;
  onDismiss: (d: Diagnostic[]) => void;
  onDim: (d: Diagnostic) => void;
  onPropose: (d: Diagnostic) => void;
  onDone: () => void;
}) {
  const [index, setIndex] = useState(0);
  const done = useRef<HTMLButtonElement>(null);
  const initial = useRef(true);
  const count = diagnostics.length;
  const current = count ? ((index % count) + count) % count : 0;
  const note = diagnostics[current];
  const groups = groupDiagnostics(diagnostics);
  const group = groups.find((item) => item.code === note?.code);
  useEffect(() => {
    onCurrent(note ?? null, initial.current);
    initial.current = false;
  }, [note]);
  useEffect(() => {
    done.current?.focus();
    return () => onCurrent(null);
  }, []);
  const step = (direction: number) => {
    if (checking) return;
    if (count === 1) onCurrent(note);
    else setIndex(current + direction);
  };
  return (
    <>
      <strong className="line-label">Review</strong>
      {!note && <span>{checking ? "Reading the draft…" : "Nothing to note in this draft."}</span>}
      <div className="review-groups">
        {groups.map((group) => (
          <button
            key={group.code}
            title={ruleLabel(group.code)}
            aria-disabled={checking}
            onClick={() => {
              if (checking) return;
              const first = diagnostics.findIndex((d) => d.code === group.code);
              setIndex(first);
              if (first === current) onCurrent(note ?? null);
            }}
          >
            {ruleLabel(group.code, group.items[0])} <b>{group.items.length}</b>
          </button>
        ))}
      </div>
      <span className="line-space" />
      <button ref={done} data-review-done onClick={onDone}>
        Done
      </button>
      {card &&
        note &&
        group &&
        createPortal(
          <>
            <span className="review-instance" aria-live="polite" title={note.message}>
              <strong>{ruleLabel(note.code, note)}</strong>
              <span>
                {group.items.indexOf(note) + 1} of {group.items.length}
              </span>
            </span>
            <button
              aria-disabled={checking}
              onClick={() => {
                if (!checking) onDim(note);
              }}
            >
              Dim it
            </button>
            {note.replacement !== undefined && (
              <button
                aria-disabled={checking}
                onClick={() => {
                  if (!checking) onPropose(note);
                }}
              >
                Propose suggestion
              </button>
            )}
            <button
              aria-disabled={checking}
              onClick={() => {
                if (checking) return;
                if (count === 1 && card.contains(card.ownerDocument.activeElement))
                  done.current?.focus({ preventScroll: true });
                onDismiss([note]);
              }}
            >
              Dismiss
            </button>
            <button aria-disabled={checking} onClick={() => step(-1)}>
              Previous
            </button>
            <button className="next-note" aria-disabled={checking} onClick={() => step(1)}>
              Next <kbd aria-hidden="true">↵</kbd>
            </button>
          </>,
          card,
        )}
    </>
  );
}
