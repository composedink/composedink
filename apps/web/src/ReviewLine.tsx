import { useEffect, useRef, useState } from "react";
import type { Diagnostic } from "@composedink/lint";
import { groupDiagnostics, ruleLabel } from "./FeedbackList";

export function ReviewLine({
  diagnostics,
  text,
  checking,
  onCurrent,
  onDismiss,
  onDim,
  onPropose,
  onAll,
  onDone,
}: {
  diagnostics: readonly Diagnostic[];
  text: string;
  checking: boolean;
  onCurrent: (d: Diagnostic | null) => void;
  onDismiss: (d: Diagnostic[]) => void;
  onDim: (d: Diagnostic) => void;
  onPropose: (d: Diagnostic) => void;
  onAll: () => void;
  onDone: () => void;
}) {
  const [index, setIndex] = useState(0);
  const next = useRef<HTMLButtonElement>(null);
  const note = diagnostics[index % diagnostics.length];
  useEffect(() => {
    onCurrent(note ?? null);
  }, [note?.from, note?.to, note?.code]);
  useEffect(() => {
    next.current?.focus();
    return () => onCurrent(null);
  }, []);
  return (
    <>
      <strong className="line-label">Review</strong>
      {note ? (
        <>
          <span className="review-message" title={note.message}>
            {ruleLabel(note.code, note)}, <b>{(index % diagnostics.length) + 1}</b> of{" "}
            {diagnostics.length}
          </span>
          <q title={text.slice(note.from, note.to)}>{text.slice(note.from, note.to)}</q>
          <button onClick={() => onDim(note)}>Dim it</button>
          {note.replacement !== undefined && (
            <button onClick={() => onPropose(note)}>Propose suggestion</button>
          )}
          <button onClick={() => onDismiss([note])}>Dismiss</button>
        </>
      ) : (
        <span>{checking ? "Reading the draft…" : "Nothing to note in this draft."}</span>
      )}
      <button ref={next} disabled={!diagnostics.length} onClick={() => setIndex((n) => n + 1)}>
        Next <kbd>↵</kbd>
      </button>
      <span className="line-space" />
      <div className="review-groups">
        {groupDiagnostics(diagnostics).map((group) => (
          <button
            key={group.code}
            title={ruleLabel(group.code)}
            onClick={() => setIndex(diagnostics.findIndex((d) => d.code === group.code))}
          >
            {ruleLabel(group.code)} <b>{group.items.length}</b>
          </button>
        ))}
      </div>
      <button onClick={onAll}>All notes</button>
      <button onClick={onDone}>Done</button>
    </>
  );
}
