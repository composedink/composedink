import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { EditorView } from "@codemirror/view";
import type { Alt } from "./editor/alternatives";
import { selectionNow } from "./editor/selection";
import { authorName, authorTag, type FeedbackRequest, type Thread } from "./editor/threads";
import type { EditorTransport } from "./editor/transport";
import { describe, Notice, type NoticeContent } from "./Notice";

export type ThreadFilter = "open" | "resolved" | "all";
/** Which comments the column and highlights show; offered once there is at least one comment. */
export function ThreadFilterSelect({
  filter,
  onFilter,
}: {
  filter: ThreadFilter;
  onFilter: (filter: ThreadFilter) => void;
}) {
  return (
    <label className="thread-filter">
      Show{" "}
      <select
        aria-label="Comment filter"
        value={filter}
        onChange={(e) => onFilter(e.target.value as ThreadFilter)}
      >
        <option value="open">Open</option>
        <option value="resolved">Resolved</option>
        <option value="all">All</option>
      </select>
    </label>
  );
}
export const shownThreads = (threads: Thread[], filter: ThreadFilter) =>
  threads.filter((t) => t.state !== "detached" && (filter === "all" || t.state === filter));
type Common = {
  id: string;
  view: EditorView | null;
  transport: EditorTransport | null;
};
/** A control's own failure, shown beside it until dismissed or the next success. */
function useNotice() {
  const [notice, setNotice] = useState<NoticeContent>();
  const shown = notice && <Notice notice={notice} onDismiss={() => setNotice(undefined)} />;
  return { shown, fail: (e: unknown) => setNotice(describe(e)), clear: () => setNotice(undefined) };
}

/** Selection comments: quote and base are captured on click, before typing is flushed. */
export function CommentComposer({
  trigger = 0,
  id,
  view,
  transport,
  hasSelection,
  onOpened,
  onDraft,
}: Common & {
  trigger?: number;
  hasSelection: boolean;
  onOpened: (thread: string) => void;
  onDraft?: (open: boolean) => void;
}) {
  const [draft, setDraftState] = useState<{ base: string; quote: string }>();
  const [text, setText] = useState("");
  const { shown, fail, clear } = useNotice();
  const setDraft = (next: typeof draft) => {
    setDraftState(next);
    onDraft?.(next !== undefined);
  };
  const openDraft = () => {
    if (!view || !transport) return;
    const at = selectionNow(view, transport.doc);
    if (at.from === at.to) return;
    setDraft({ base: at.base, quote: view.state.sliceDoc(at.from, at.to) });
    setText("");
  };
  useEffect(() => {
    if (trigger) openDraft();
  }, [trigger]);
  const composer = draft && (
    <form
      aria-label="New comment"
      className="comment-input"
      onSubmit={(event) => {
        event.preventDefault();
        if (!transport || !text.trim()) return;
        void transport
          .operation("thread.open", {
            id,
            base: draft.base,
            quote: draft.quote,
            text,
            request: crypto.randomUUID(),
          })
          .then((result) => {
            setDraft(undefined);
            clear();
            if (result && typeof result === "object" && "thread" in result)
              onOpened(String(result.thread));
          })
          .catch(fail);
      }}
    >
      <label htmlFor="comment-text">Comment</label>
      <input
        id="comment-text"
        aria-label="Comment text"
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
      />
      <button>Post comment</button>
      <button type="button" onClick={() => setDraft(undefined)}>
        Discard
      </button>
    </form>
  );
  return (
    <div className="comment-composer">
      {!draft && hasSelection && (
        <button
          disabled={!hasSelection}
          title={hasSelection ? "Comment on the selected text" : "Select text to comment on it"}
          onClick={openDraft}
        >
          Comment
        </button>
      )}
      {draft && <blockquote>{draft.quote}</blockquote>}
      {composer}
      {shown}
    </div>
  );
}

function ThreadCard({
  id,
  thread,
  transport,
  open,
  question,
  quote,
  onGo,
  reply,
  onReply,
  onResolved,
}: Omit<Common, "view"> & {
  thread: Thread;
  open: boolean;
  question?: string;
  quote: string;
  onGo?: () => void;
  reply: string;
  onReply: (text: string) => void;
  onResolved: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const startedOpen = useRef(thread.state === "open");
  const [resolvedHere, setResolvedHere] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<{ action: "send" | "resolve"; notice: NoticeContent }>();
  const address = `Reply to ${authorName(thread.messages[0]?.by ?? { kind: "human" })}`;
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  const perform = async (action: "send" | "resolve") => {
    if (!transport || pending || (action === "send" && !reply.trim())) return;
    setPending(true);
    setFailure(undefined);
    try {
      const target = { id, thread: thread.thread };
      if (action === "send") {
        await transport.operation("thread.reply", { ...target, text: reply });
        onReply("");
        if (input.current?.getClientRects().length) input.current.focus();
      } else {
        setResolvedHere(true);
        await transport.operation("thread.resolve", target);
        onResolved();
      }
    } catch (error) {
      if (action === "resolve") setResolvedHere(false);
      setFailure({ action, notice: describe(error) });
    } finally {
      setPending(false);
    }
  };
  return (
    <article className="thread active" data-thread={thread.thread} data-state={thread.state}>
      {question && <p className="thread-question">Q: {question}</p>}
      {quote && <blockquote className="sr-only">{quote}</blockquote>}
      {thread.messages.map((m, i) => {
        const tag = authorTag(m.by);
        return (
          <p className="message" key={i}>
            <strong>{authorName(m.by)}</strong>
            {tag && <span className="author-tag"> {tag}</span>} {m.text}
          </p>
        );
      })}
      {thread.state === "resolved" && (
        <p className="muted" aria-live="polite">
          {startedOpen.current && !resolvedHere ? "Resolved elsewhere." : "Resolved."}
        </p>
      )}
      <form
        className="reply-input"
        onSubmit={(event) => {
          event.preventDefault();
          void perform("send");
        }}
      >
        <input
          ref={input}
          aria-label="Reply"
          value={reply}
          placeholder={address}
          readOnly={pending}
          onChange={(event) => onReply(event.target.value)}
        />
        <div className="thread-actions">
          {thread.state === "open" && (
            <button
              className="link"
              type="button"
              disabled={pending}
              onClick={() => void perform("resolve")}
            >
              Resolve
            </button>
          )}
          {onGo && (
            <button className="link" type="button" onClick={onGo}>
              Go to text
            </button>
          )}
          <span className="line-space" />
          <button className="primary" type="submit" disabled={pending || !reply.trim()}>
            Send <kbd aria-hidden="true">↵</kbd>
          </button>
        </div>
        {failure && (
          <Notice
            className={`thread-failure thread-failure-${failure.action}`}
            notice={failure.notice}
            onDismiss={() => setFailure(undefined)}
          />
        )}
      </form>
    </article>
  );
}

export function ThreadColumn({
  id,
  view,
  transport,
  threads,
  requests,
  filter,
  active,
  onActive,
  open,
}: Common & {
  open: boolean;
  threads: Thread[];
  requests: FeedbackRequest[];
  filter: ThreadFilter;
  active: string | null;
  onActive: Dispatch<SetStateAction<string | null>>;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const pinned =
    open && filter === "open"
      ? threads.find((t) => t.thread === active && t.state === "resolved")
      : undefined;
  const candidates = [
    ...shownThreads(threads, filter),
    ...(pinned ? [pinned] : []),
    ...threads.filter((t) => t.state === "detached"),
  ];
  const current = candidates.find((t) => t.thread === active) ?? candidates[0];
  useEffect(() => {
    if (open && current && current.thread !== active) onActive(current.thread);
    else if (!open && active && active !== current?.thread) onActive(null);
  }, [open, current?.thread, active]);
  const index = current ? candidates.indexOf(current) : 0;
  const questions = new Map(requests.flatMap((r) => r.questions.map((q) => [q.id, q.text])));
  const go = (t: Thread) => {
    if (!view || t.from === null) return;
    view.dispatch({
      selection: { anchor: t.from, head: t.to ?? t.from },
      effects: EditorView.scrollIntoView(t.from, { y: "center" }),
    });
    view.focus();
  };
  return (
    <section className="thread-column" aria-label="Comments">
      {candidates.length > 1 && (
        <nav aria-label="Comment navigation">
          <button
            onClick={() =>
              onActive(candidates[(index + candidates.length - 1) % candidates.length].thread)
            }
          >
            Previous comment
          </button>
          <span>
            {index + 1} of {candidates.length}
          </span>
          <button onClick={() => onActive(candidates[(index + 1) % candidates.length].thread)}>
            Next comment
          </button>
        </nav>
      )}
      {current ? (
        <ThreadCard
          key={current.thread}
          reply={drafts[current.thread] ?? ""}
          onReply={(text) => setDrafts((d) => ({ ...d, [current.thread]: text }))}
          id={id}
          thread={current}
          transport={transport}
          open={open}
          question={
            current.question ? (questions.get(current.question) ?? current.question) : undefined
          }
          quote={
            current.from !== null && current.to !== null && view
              ? view.state.sliceDoc(current.from, Math.min(current.to, current.from + 120))
              : ""
          }
          onGo={current.from === null ? undefined : () => go(current)}
          onResolved={() => {
            if (filter === "open") onActive((id) => (id === current.thread ? null : id));
          }}
        />
      ) : (
        <p className="muted">No comments to show.</p>
      )}
      {current?.state === "detached" && <p>The text this comment was on was deleted.</p>}
    </section>
  );
}

/** Directed questions to the model; answers group by question, linking notes and rewrites. */
export function FeedbackPanel({
  trigger = 0,
  onAlternative,
  id,
  view,
  transport,
  kind,
  requests,
  threads,
  alts,
  onThread,
}: Common & {
  kind: string;
  onAlternative?: () => void;
  trigger?: number;
  requests: FeedbackRequest[];
  threads: Thread[];
  alts: Alt[];
  onThread: (thread: string) => void;
}) {
  const [questions, setQuestions] = useState<string[]>();
  const [asking, setAsking] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const { shown, fail, clear } = useNotice();
  const start = () =>
    void transport
      ?.operation("kind.read", { kind })
      .then((result) => {
        const files =
          result && typeof result === "object" && "files" in result
            ? (result.files as Record<string, string>)
            : {};
        const seeded: unknown = JSON.parse(files["kind.json"] ?? "{}").questions;
        setQuestions(Array.isArray(seeded) ? seeded.map(String) : [""]);
        clear();
      })
      .catch(fail);
  useEffect(() => {
    if (trigger) start();
  }, [trigger]);
  const ask = (event: React.FormEvent) => {
    event.preventDefault();
    if (!transport || !questions || abort.current) return;
    const controller = new AbortController();
    abort.current = controller;
    setAsking(true);
    clear();
    void transport
      .operation(
        "feedback.request",
        {
          id,
          to: ["model"],
          questions: questions.filter((q) => q.trim()),
          request: crypto.randomUUID(),
        },
        controller.signal,
      )
      .then(() => setQuestions(undefined))
      // The form stays open with the failure under it; a cancelled request says so.
      .catch(fail)
      .finally(() => {
        abort.current = null;
        setAsking(false);
      });
  };
  const showAlt = (alt: Alt) => {
    onAlternative?.();
    if (!view) return;
    view.dispatch({
      selection: { anchor: alt.from },
      effects: EditorView.scrollIntoView(alt.from, { y: "center" }),
    });
    view.focus();
  };
  return (
    <section className="feedback-panel" aria-label="Model feedback">
      {!questions && (
        <button onClick={start} disabled={asking}>
          Ask the model
        </button>
      )}
      {questions && (
        <form aria-label="Feedback questions" onSubmit={ask}>
          {questions.map((q, i) => (
            <div className="question-field" key={i}>
              <textarea
                aria-label={`Question ${i + 1}`}
                autoFocus={i === 0}
                value={q}
                onChange={(e) =>
                  setQuestions(questions.map((v, j) => (j === i ? e.target.value : v)))
                }
              />
              <button
                type="button"
                aria-label={`Remove question ${i + 1}`}
                onClick={() => setQuestions(questions.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </div>
          ))}
          <button type="button" onClick={() => setQuestions([...questions, ""])}>
            Add question
          </button>
          <button disabled={asking || !questions.some((q) => q.trim())}>Ask</button>
          <button type="button" disabled={asking} onClick={() => setQuestions(undefined)}>
            Close
          </button>
        </form>
      )}
      {shown}
      {requests.map((r) => (
        <article className="request" key={r.request} data-status={r.state.status}>
          {r.state.status === "pending" && !r.to.includes("model") && (
            <p>
              Waiting for guests on{" "}
              {r.to.map((to) => `link ${to.slice("link:".length, "link:".length + 6)}`).join(", ")}
            </p>
          )}
          {r.state.status === "pending" && r.to.includes("model") && (
            <p>
              Waiting for the model…{" "}
              {asking && (
                <button type="button" onClick={() => abort.current?.abort()}>
                  Cancel request
                </button>
              )}
            </p>
          )}
          {r.state.status === "failed" && <Notice notice={describe(r.state.message)} />}
          {r.state.status === "answered" &&
            r.questions.map((q) => {
              const answer =
                r.state.status === "answered"
                  ? r.state.answers.find((a) => a.question === q.id)
                  : undefined;
              return (
                <section className="answer" key={q.id} data-question={q.id}>
                  <h4>{q.text}</h4>
                  <p>{answer?.text}</p>
                  {answer?.threads.map((t) => (
                    <button key={t} className="answer-note" onClick={() => onThread(t)}>
                      Note: {threads.find((x) => x.thread === t)?.messages[0]?.text ?? t}
                    </button>
                  ))}
                  {answer?.alternatives.map((a) => {
                    const alt = alts.find((x) => x.id === a);
                    return alt ? (
                      <button key={a} className="answer-rewrite" onClick={() => showAlt(alt)}>
                        Show suggested rewrite ({alt.count - 1})
                      </button>
                    ) : (
                      <span key={a} className="answer-rewrite">
                        Suggested rewrite settled
                      </span>
                    );
                  })}
                  {!!answer?.detached.length && (
                    <span>
                      {answer.detached.length} suggested rewrite(s) could not attach: their text was
                      deleted.
                    </span>
                  )}
                </section>
              );
            })}
        </article>
      ))}
    </section>
  );
}
