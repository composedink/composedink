import { useQuietChrome } from "./useQuietChrome";
import { ReviewLine } from "./ReviewLine";
import { setReviewNote, reviewMark } from "./editor/diagnostics";
import { selectionBar } from "./editor/selection-bar";
import { rewriteKeys, rewriteSelection } from "./editor/rewrite";
import { lintFeedback, lintBase, type Measured } from "./editor/lint";
import type { Diagnostic, LintSettings, LintSnapshot } from "@composedink/lint";
import { SentenceSparkline } from "./SentenceSparkline";
import { FeedbackList } from "./FeedbackList";
import { ago } from "./time";
import { parseSchema } from "@composedink/blocks";
import { dimControls } from "./editor/dim";
import { readZen, writeZen, zenKeys } from "./editor/zen";
import { frontmatterFold, settingsEdit, unfold } from "./editor/frontmatter";
import { undoTyping, redoTyping } from "./editor/sync";
import { TitleField, ReadingSettings, type Field } from "./Settings";
import { describe, Notice, type NoticeContent } from "./Notice";
import { SignInState } from "./Account";
import { Shortcuts } from "./Shortcuts";
import { kindName } from "./NewPost";
import { selection as captureSelection } from "./editor/selection";
import { alternativeKeys, type Alt } from "./editor/alternatives";
import {
  alternativeWidget,
  setAlternatives,
  writeAnotherVersion,
  sliderScope,
  type AltAction,
} from "./editor/alternative-widget";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { EditorView } from "@codemirror/view";
import { LoroDoc } from "loro-crdt";
import {
  altViews,
  bodyWords,
  frontmatterBlock,
  frontmatterProblem,
  frontmatterValues,
  setFrontmatterField,
} from "@composedink/core";
import { sourceEditor } from "./editor/editor";
import { EditorTransport, type SaveState } from "./editor/transport";
import { SessionStatus, type Session } from "./SessionStatus";
import { ShareButton, SharePanel } from "./SharePanel";
import {
  readRequests,
  readThreads,
  threadHighlights,
  type FeedbackRequest,
  type Thread,
} from "./editor/threads";
import {
  CommentComposer,
  FeedbackPanel,
  ThreadColumn,
  ThreadFilterSelect,
  shownThreads,
  type ThreadFilter,
} from "./ThreadColumn";

/** Flip (next, prev) or resolve (keep, ghost) one alternative. */
const altOperation = (connection: EditorTransport, alt: string, action: AltAction) =>
  connection.operation(
    action === "keep" || action === "ghost" ? "alt.resolve" : "alt.flip",
    action === "keep" || action === "ghost"
      ? { doc: connection.id, alt, rest: action === "ghost" ? "ghost" : "stash" }
      : { doc: connection.id, alt, to: action },
  );
const REASON: Record<string, string> = {
  cut: "Cut",
  alt: "Not kept",
  detached: "Its text was deleted",
};
type Slot = "page" | "rewrite" | "alternative" | "stash" | "feedback" | "action";
type Inspection = {
  deps: unknown;
  blocks: { tag: string; version: string; props: unknown; validation: string }[];
  diagnostic: string;
};
export function PostEditor({ id, panels }: { id: string; panels?: ReactNode }) {
  const [rewriting, setRewriting] = useState(false);
  const rewriteAbort = useRef<AbortController | null>(null);
  const parent = useRef<HTMLDivElement>(null);
  const editorView = useRef<EditorView | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const diagnosticBase = useRef("");
  const [measured, setMeasured] = useState<Measured & { current: boolean }>();
  const feedback = useRef<ReturnType<typeof lintFeedback> | null>(null);
  const [stash, setStash] = useState<{ id: string; text: string; reason?: string; at?: number }[]>(
    [],
  );
  const [commentTrigger, setCommentTrigger] = useState(0);
  const [askTrigger, setAskTrigger] = useState(0);
  const [composing, setComposing] = useState(false);
  const transport = useRef<EditorTransport | null>(null);
  const [currentAlt, setCurrentAlt] = useState<Alt | null>(null);
  const [writingVersion, setWritingVersion] = useState(false);
  const [alts, setAlts] = useState<Alt[]>([]);
  const liveAlts = useRef<Alt[]>([]);
  const [status, setStatus] = useState<SaveState>("Connecting");
  const [session, setSession] = useState<Session>();
  const [surface, setSurface] = useState<"rest" | "review" | "comments" | "more" | "ask" | "share">(
    "rest",
  );
  const closeSurface = () => setSurface("rest");
  const surfaceNow = useRef(surface);
  const [replyLine, setReplyLine] = useState<HTMLDivElement | null>(null);
  const [selectionWords, setSelectionWords] = useState(0);
  const [settingFields, setSettingFields] = useState<Field[]>(["title"]);
  const [inspection, setInspection] = useState<Inspection>();
  const [previewDiagnostics, setPreviewDiagnostics] = useState<unknown>();
  // One failure, once, beside the control that failed; `page` is for operations with no control.
  const [notices, setNotices] = useState<Partial<Record<Slot, NoticeContent>>>({});
  const fail = (slot: Slot) => (error: unknown) =>
    setNotices((n) => {
      const next = describe(error);
      return n[slot]?.title === next.title && n[slot]?.detail === next.detail
        ? n
        : { ...n, [slot]: next };
    });
  const clear = (slot: Slot) => () =>
    setNotices((n) => {
      if (!n[slot]) return n;
      const { [slot]: _, ...rest } = n;
      return rest;
    });
  const notice = (slot: Slot, className?: string) =>
    notices[slot] && (
      <Notice className={className} notice={notices[slot]} onDismiss={clear(slot)} />
    );
  const [result, setResult] = useState<unknown>();
  const [preview, setPreview] = useState("");
  const [zen, setZen] = useState(readZen);
  const zenNow = useRef(zen);
  const chrome = useQuietChrome(zen, closeSurface);
  const closeChrome = () => {
    closeSurface();
    requestAnimationFrame(() =>
      chrome.main.current
        ?.querySelector<HTMLElement>(".writing-line a:not([hidden]), .writing-line button")
        ?.focus(),
    );
  };
  useEffect(() => {
    if (surface !== "more" && surface !== "ask" && surface !== "share" && surface !== "comments")
      return;
    const labels = { more: "More", ask: "Ask", share: "Share sheet", comments: "Comment sheet" };
    const frame = requestAnimationFrame(() => {
      const sheet = chrome.main.current?.querySelector<HTMLElement>(
        `section[aria-label="${labels[surface]}"]`,
      );
      const target =
        (surface === "comments"
          ? chrome.main.current?.querySelector<HTMLElement>(".reply-line input")
          : null) ??
        sheet?.querySelector<HTMLElement>(
          "input:not(:disabled),textarea:not(:disabled),select:not(:disabled)",
        ) ??
        sheet?.querySelector<HTMLElement>("button");
      target?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [surface]);
  const [source, setSource] = useState("");
  const [reading, setReading] = useState<Partial<Record<Field, string | number>>>({});
  const [kind, setKind] = useState<{ kind: string; warnings: string[] }>();
  const [threads, setThreads] = useState<Thread[]>([]);
  const liveThreads = useRef<Thread[]>([]);
  const [requests, setRequests] = useState<FeedbackRequest[]>([]);
  const [filter, setFilter] = useState<ThreadFilter>("open");
  const filterNow = useRef(filter);
  const [active, setActive] = useState<string | null>(null);
  const activeNow = useRef(active);
  const [hasSelection, setHasSelection] = useState(false);
  const toggleZen = () => {
    setSurface("rest");
    zenNow.current = !zenNow.current;
    writeZen(zenNow.current);
    setZen(zenNow.current);
  };
  useEffect(() => {
    feedback.current?.setZen(zen);
  }, [zen]);
  // Threads keep syncing while the sheet is closed or zen hides their marks.
  useEffect(() => {
    surfaceNow.current = surface;
    filterNow.current = filter;
    activeNow.current = active;
    editorView.current?.dispatch({});
  }, [filter, active, zen, surface]);
  useEffect(() => {
    if (surface !== "comments") return;
    const thread = liveThreads.current.find((t) => t.thread === active);
    if (thread?.from !== null && thread?.from !== undefined)
      editorView.current?.dispatch({
        effects: EditorView.scrollIntoView(thread.from, { y: "center" }),
      });
  }, [active, surface]);
  // Written, never read at startup: the desktop smoke reads the last-opened slug from here.
  useEffect(() => localStorage.setItem("composed.selectedDocument", id), [id]);
  const [title, setTitle] = useState(id);
  useEffect(() => {
    const doc = new LoroDoc();
    doc.configTextStyle({ dim: { expand: "none" } });
    const lint = lintFeedback(
      doc,
      (items, base, sentences) => {
        setDiagnostics(items);
        diagnosticBase.current = base;
        setMeasured(sentences && { ...sentences, current: sentences.base === base });
      },
      fail("page"),
    );
    feedback.current = lint;
    lint.setZen(zenNow.current);
    let view: EditorView | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const refreshThreads = () => {
      liveThreads.current = readThreads(doc);
      setThreads(liveThreads.current);
      setRequests(readRequests(doc));
    };
    const rewrite = (v: EditorView) => {
      if (rewriteAbort.current) return;
      const controller = new AbortController();
      rewriteAbort.current = controller;
      setRewriting(true);
      clear("rewrite")();
      const at = rewriteSelection(v, doc);
      void connection
        .operation(
          "alt.rewrite",
          { doc: id, at, count: 3, request: crypto.randomUUID() },
          controller.signal,
        )
        .then(clear("rewrite"), (e) => {
          if (!controller.signal.aborted) fail("rewrite")(e);
        })
        .finally(() => {
          rewriteAbort.current = null;
          setRewriting(false);
        });
    };
    const toggleDim = (v: EditorView) => {
      void captureSelection(v, connection)
        .then((at) =>
          connection.operation("ghost.set", {
            doc: id,
            at,
            dim: !(() => {
              let offset = 0,
                marked = 0;
              for (const p of doc.getText("mdx").toDelta()) {
                const end = offset + (p.insert?.length ?? 0);
                if (p.attributes?.dim)
                  marked += Math.max(0, Math.min(end, at.to) - Math.max(offset, at.from));
                offset = end;
              }
              return marked === at.to - at.from;
            })(),
          }),
        )
        .catch(fail("page"));
    };
    const connection = new EditorTransport(
      doc,
      id,
      setStatus,
      () => {
        const opening = !view;
        if (!view && parent.current)
          view = sourceEditor(parent.current, doc, [
            lint.extension,
            reviewMark,
            frontmatterFold,
            zenKeys(toggleZen),
            rewriteKeys(rewrite),
            dimControls(doc, toggleDim),
            selectionBar(
              (action, v) => {
                if (action === "suggest") rewrite(v);
                if (action === "dim") toggleDim(v);
                if (action === "comment") {
                  setSurface("comments");
                  setCommentTrigger((n) => n + 1);
                }
                if (action === "ask") {
                  setSurface("ask");
                  setAskTrigger((n) => n + 1);
                }
              },
              async (v, text) => {
                const at = await captureSelection(v, connection);
                return connection.operation("alt.propose", {
                  doc: id,
                  at,
                  versions: [text],
                  by: { kind: "human" },
                });
              },
            ),
            alternativeWidget(
              (alt, action) => altOperation(connection, alt, action).then(clear("alternative")),
              (alt, text) =>
                connection
                  .operation("alt.add", { doc: id, alt, text, by: { kind: "human" } })
                  .then(clear("alternative")),
              (alt, writing) => {
                setCurrentAlt(alt);
                setWritingVersion(writing);
              },
              fail("alternative"),
            ),
            threadHighlights(() => ({
              shown: zenNow.current ? [] : shownThreads(liveThreads.current, filterNow.current),
              active: surfaceNow.current === "comments" ? activeNow.current : null,
            })),
            EditorView.domEventHandlers({
              click: (event) => {
                const id = (event.target as HTMLElement)
                  .closest("[data-thread]")
                  ?.getAttribute("data-thread");
                if (id) {
                  setActive(id);
                  setSurface("comments");
                }
                return false;
              },
            }),
            alternativeKeys(
              () => liveAlts.current,
              (alt, action) => {
                void connection;
                altOperation(connection, alt, action).then(
                  clear("alternative"),
                  fail("alternative"),
                );
              },
            ),
            EditorView.updateListener.of((update) => {
              // Anchors resolve on this replica, so comments follow typing before acknowledgement.
              if (update.docChanged) refreshThreads();
              const { from, to } = update.state.selection.main;
              setHasSelection(from !== to);
              if (from !== to) chrome.revealSelection();
              setSelectionWords(bodyWords(update.state.sliceDoc(from, to)));
              // The editor's own selection (UTF-16 offsets), for specs that wait on it.
              parent.current?.setAttribute("data-selection", `${from}-${to}`);
            }),
          ]);
        refreshThreads();
        const valid = altViews(doc);
        liveAlts.current = valid;
        setAlts(valid);
        view?.dispatch({ effects: setAlternatives.of(valid) });
        const source = doc.getText("mdx").toString();
        setSource(source);
        const front = frontmatterValues(source).title;
        setTitle(typeof front === "string" && front.trim() ? front.trim() : id);
        if (opening && view) {
          // The writer lands in the body, after the settings block and its blank line.
          const end = frontmatterBlock(source)?.to ?? 0;
          const anchor = Math.min(source.length, source[end] === "\n" ? end + 1 : end);
          view.dispatch({ selection: { anchor }, scrollIntoView: true });
          view.focus();
        }
        setStash(
          doc
            .getMovableList("stash")
            .toArray()
            .filter(
              (v): v is { id: string; text: string; reason?: string; at?: number } =>
                !!v &&
                typeof v === "object" &&
                "id" in v &&
                "text" in v &&
                typeof v.id === "string" &&
                typeof v.text === "string",
            ),
        );
        editorView.current = view ?? null;
        clearTimeout(timer);
        timer = setTimeout(() => {
          // Effective rules come from the authority on every inspection, so kind and rule
          // changes reach the worker inside its immutable snapshot.
          void connection
            .operation("rules.effective", { id })
            .then((result) => {
              if (!result || typeof result !== "object" || !("rules" in result)) return;
              const { warnings, ...settings } = result as LintSettings & { warnings: string[] };
              lint.setSettings(settings);
              const recorded = doc.getMap("meta").get("kind");
              const kindId = typeof recorded === "string" ? recorded : "post";
              setKind({ kind: kindId, warnings });
              setReading({
                reader: settings.reader,
                medium: settings.medium,
                budget: settings.budget,
              });
            })
            .catch(fail("page"));
          void connection
            .operation("doc.read", { doc: id })
            .then((result) => {
              if (
                !result ||
                typeof result !== "object" ||
                !("blocks" in result) ||
                !("deps" in result) ||
                !("diagnostic" in result) ||
                !Array.isArray(result.blocks) ||
                typeof result.diagnostic !== "string"
              )
                return;
              const lintBlocks: NonNullable<LintSnapshot["blocks"]>[number][] = [];
              const blocks: Inspection["blocks"] = [];
              for (const block of result.blocks) {
                if (
                  !block ||
                  typeof block !== "object" ||
                  typeof block.tag !== "string" ||
                  typeof block.version !== "string" ||
                  typeof block.validation !== "string"
                )
                  return;
                if (
                  "schema" in block &&
                  typeof block.from === "number" &&
                  typeof block.to === "number"
                ) {
                  const schema = parseSchema(block.schema);
                  if (schema.type === "object")
                    lintBlocks.push({ from: block.from, to: block.to, props: block.props, schema });
                }
                blocks.push({
                  tag: block.tag,
                  version: block.version,
                  props: block.props,
                  validation: block.validation,
                });
              }
              if ("base" in result && typeof result.base === "string")
                lint.setBlocks(result.base, lintBlocks);
              setInspection({ blocks, deps: result.deps, diagnostic: result.diagnostic });
            })
            .catch(fail("page"));
        }, 150);
      },
      {
        session: (value) => setSession(value as Session),
        error: fail("page"),
        preview: setPreviewDiagnostics,
      },
    );
    transport.current = connection;
    return () => {
      clearTimeout(timer);
      rewriteAbort.current?.abort();
      connection.destroy();
      lint.destroy();
      view?.destroy();
      transport.current = null;
      feedback.current = null;
    };
  }, [id]);
  const rhythm = diagnostics.filter((d) => d.code === "rhythm").length;
  // Counts and the settings notice read the live text: the body counts whether or not the block parses.
  const words = bodyWords(source);
  const budget = typeof reading.budget === "number" ? reading.budget : undefined;
  const over = budget ? words - budget : 0;
  const problem = frontmatterProblem(source);
  const editSetting = (field: Field, value: string | number) => {
    const v = editorView.current;
    if (!v) return;
    v.dispatch({
      changes: setFrontmatterField(v.state.doc.toString(), field, value),
      annotations: settingsEdit.of(true),
      userEvent: "input.settings",
    });
  };
  // Offsets are only valid at the base they were measured at; never select unrelated prose.
  const jump = (sentence: { from: number; to: number }, base: string) => {
    setSurface("rest");
    const v = editorView.current,
      c = transport.current;
    if (!v || !c || lintBase(c.doc) !== base || sentence.to > v.state.doc.length) return;
    v.dispatch({
      selection: { anchor: sentence.from, head: sentence.to },
      effects: EditorView.scrollIntoView(sentence.from, { y: "center" }),
    });
    v.focus();
  };
  // The caret moves to the next alternative after it (wrapping), where the widget appears.
  const nextAlternative = () => {
    setSurface("rest");
    const v = editorView.current;
    if (!v || !alts.length) return;
    const head = v.state.selection.main.head;
    const sorted = [...alts].sort((a, b) => a.from - b.from);
    const target = sorted.find((a) => a.from > head) ?? sorted[0];
    v.dispatch({
      selection: { anchor: target.from },
      effects: EditorView.scrollIntoView(target.from, { y: "center" }),
    });
    v.focus();
  };
  const propose = (d: Diagnostic) => {
    const c = transport.current;
    const base = diagnosticBase.current;
    if (!c || d.replacement === undefined || base !== lintBase(c.doc)) return;
    void c
      .flush()
      .then(() => {
        if (base !== lintBase(c.doc)) return;
        return c.operation("alt.propose", {
          doc: id,
          at: { base, view: "full", from: d.from, to: d.to },
          versions: [d.replacement],
          by: { kind: "human" },
        });
      })
      .then(clear("feedback"), fail("feedback"));
  };
  const stashOp = (
    name: string,
    input: (at: Awaited<ReturnType<typeof captureSelection>>) => object,
  ) => {
    const v = editorView.current,
      c = transport.current;
    if (v && c)
      void captureSelection(v, c)
        .then((at) => c.operation(name, input(at)))
        .then(clear("stash"), fail("stash"));
  };
  async function action(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = fields.get("operation");
    const raw = fields.get("input");
    if (typeof name !== "string" || typeof raw !== "string") return;
    try {
      const input: unknown = JSON.parse(raw);
      setResult(await transport.current?.operation(name, input));
      clear("action")();
    } catch (e) {
      fail("action")(e);
    }
  }
  const previewUrl = preview.trim();
  const previewHint =
    previewUrl && !/^https?:\/\//.test(previewUrl)
      ? `Start the address with http:// or https://, for example http://${previewUrl.replace(/^\/+/, "")}`
      : undefined;
  useEffect(() => {
    if (surface !== "more" || !transport.current || !kind) return;
    void transport.current
      .operation("kind.read", { kind: kind.kind })
      .then((result) => {
        if (
          !result ||
          typeof result !== "object" ||
          !("files" in result) ||
          !result.files ||
          typeof result.files !== "object" ||
          !("kind.json" in result.files) ||
          typeof result.files["kind.json"] !== "string"
        )
          return;
        const config: unknown = JSON.parse(result.files["kind.json"]);
        if (
          config &&
          typeof config === "object" &&
          "frontmatter" in config &&
          Array.isArray(config.frontmatter)
        )
          setSettingFields([
            "title",
            ...(["reader", "medium", "budget"] as const).filter(
              (field) => Array.isArray(config.frontmatter) && config.frontmatter.includes(field),
            ),
          ]);
      })
      .catch(fail("page"));
  }, [surface, kind?.kind]);
  const reviewCurrent = (note: Diagnostic | null) => {
    const view = editorView.current;
    if (!view) return;
    const valid =
      note && transport.current && lintBase(transport.current.doc) === diagnosticBase.current
        ? note
        : null;
    view.dispatch({
      effects: [
        setReviewNote.of(valid),
        ...(valid ? [EditorView.scrollIntoView(valid.from, { y: "center" })] : []),
      ],
    });
  };
  const dimNote = (note: Diagnostic) => {
    const connection = transport.current;
    if (!connection || lintBase(connection.doc) !== diagnosticBase.current) return;
    void connection
      .operation("ghost.set", {
        doc: id,
        at: { base: diagnosticBase.current, view: "full", from: note.from, to: note.to },
        dim: true,
      })
      .catch(fail("feedback"));
  };
  const undoSetting = (redo: boolean) => {
    const doc = transport.current?.doc;
    if (doc) void (redo ? redoTyping(doc) : undoTyping(doc));
  };
  const selectSurface = (next: typeof surface) => {
    setSurface(next);
    if (next === "comments" && !active) setActive(shownThreads(threads, filter)[0]?.thread ?? null);
  };
  const contextualAlt = currentAlt && !chrome.typing && !zen ? currentAlt : null;
  const showSummary =
    surface !== "comments" &&
    surface !== "review" &&
    !(surface === "rest" && (contextualAlt || hasSelection));
  return (
    <main
      ref={chrome.main}
      className={`editor quiet${zen ? " zen" : ""}${surface === "review" ? " reviewing" : ""}`}
      data-awake={
        chrome.awake ||
        surface !== "rest" ||
        !!contextualAlt ||
        (!zen && hasSelection && !chrome.typing)
      }
      data-typing={chrome.typing}
      onPointerMove={chrome.onPointerMove}
      onFocusCapture={chrome.onFocusCapture}
      onKeyDownCapture={chrome.onKeyDownCapture}
      onBeforeInputCapture={chrome.onBeforeInputCapture}
    >
      <h1 className="sr-only" title={id}>
        {title}
      </h1>
      <div className="workspace">
        <section className="writing" aria-label="Writing">
          <div className="source-row">
            <div className="editor-column">
              <TitleField
                text={source}
                blocked={problem && "Fix the settings block first: its text cannot be read."}
                onEdit={editSetting}
                onUndo={(redo) => {
                  const doc = transport.current?.doc;
                  if (doc) void (redo ? redoTyping(doc) : undoTyping(doc));
                }}
              />
              <div className="source-editor" ref={parent} />
            </div>
          </div>
        </section>
      </div>
      <div className="quiet-chrome">
        <div className="surface-notices">
          {notice("page")}
          {notice("rewrite")}
          {notice("alternative")}
          {surface !== "more" && notice("feedback")}
          {problem && (
            <Notice
              className="settings-problem"
              notice={{
                code: "SettingsMalformed",
                title: `The post's settings block is malformed (line ${problem.line}): ${problem.message}`,
                detail:
                  "Words, rhythm and feedback still read the body; the settings are ignored until the block is fixed.",
              }}
              actions={
                <button
                  type="button"
                  onClick={() => editorView.current && unfold(editorView.current)}
                >
                  Unfold
                </button>
              }
            />
          )}
          {rewriting && (
            <p className="working">
              Rewriting selection…{" "}
              <button onClick={() => rewriteAbort.current?.abort()}>Cancel rewrite</button>
            </p>
          )}
        </div>
        {surface === "share" && session?.signedIn && (
          <section className="surface-sheet" aria-label="Share sheet">
            <button className="sheet-close" onClick={closeChrome}>
              Close
            </button>
            <SharePanel id={id} transport={transport.current} />
          </section>
        )}
        {
          <section className="surface-sheet" aria-label="Ask" hidden={surface !== "ask"}>
            <button className="sheet-close" onClick={closeChrome}>
              Done
            </button>
            <FeedbackPanel
              trigger={askTrigger}
              onAlternative={closeSurface}
              id={id}
              view={editorView.current}
              transport={transport.current}
              kind={kind?.kind ?? "post"}
              requests={requests}
              threads={threads}
              alts={alts}
              onThread={(thread) => {
                const target = threads.find((t) => t.thread === thread);
                if (target?.state === "resolved" && filter === "open") setFilter("all");
                setActive(thread);
                setSurface("comments");
              }}
            />
          </section>
        }
        {
          <section
            className="surface-sheet comments-sheet"
            aria-label="Comment sheet"
            hidden={surface !== "comments"}
          >
            <div className="sheet-heading">
              <h2>Comments {threads.length || ""}</h2>
              <button onClick={closeChrome}>Done</button>
            </div>
            {threads.length > 0 && <ThreadFilterSelect filter={filter} onFilter={setFilter} />}
            <CommentComposer
              trigger={commentTrigger}
              id={id}
              view={editorView.current}
              transport={transport.current}
              hasSelection={hasSelection}
              onOpened={setActive}
              onDraft={setComposing}
              replyLine={replyLine}
            />
            {!composing && (
              <ThreadColumn
                id={id}
                view={editorView.current}
                transport={transport.current}
                threads={threads}
                requests={requests}
                filter={filter}
                active={active}
                onActive={setActive}
                open={surface === "comments"}
                replyLine={replyLine}
              />
            )}
          </section>
        }
        {
          <section
            className="surface-sheet more-sheet"
            aria-label="More"
            hidden={surface !== "more"}
          >
            <div className="sheet-heading">
              <h2>More</h2>
              <button onClick={closeChrome}>Done</button>
            </div>
            <ReadingSettings
              text={source}
              reading={reading}
              fields={settingFields}
              blocked={!!problem}
              onEdit={editSetting}
              onUndo={undoSetting}
              onSource={() => {
                closeSurface();
                if (editorView.current) unfold(editorView.current);
              }}
            />
            <div className="more-controls">
              <button
                onClick={() =>
                  void transport.current?.undoOperation().then(clear("page"), fail("page"))
                }
              >
                Undo operation
              </button>
              <button
                onClick={() => {
                  setSurface("ask");
                  setAskTrigger((n) => n + 1);
                }}
              >
                Ask the model
              </button>
              <SignInState session={session} />
              <SessionStatus session={session} />
              {!zen && kind && <span data-testid="kind">Kind: {kindName(kind.kind)}</span>}
              {kind?.warnings.map((warning) => (
                <span className="warning" data-testid="kind-warning" key={warning} title={warning}>
                  {warning}
                </span>
              ))}
              {!zen && rhythm > 0 && (
                <span data-testid="soft-count">
                  {rhythm} {rhythm === 1 ? "rhythm note" : "rhythm notes"}
                </span>
              )}
              {!zen && measured && (
                <SentenceSparkline
                  sentences={measured.sentences}
                  current={measured.current}
                  onJump={(sentence) => jump(sentence, measured.base)}
                />
              )}
              {!zen && <Shortcuts />}
              <button
                className="zen-toggle"
                aria-pressed={zen}
                onClick={toggleZen}
                title="Zen (⌘⇧.)"
              >
                Zen
              </button>
            </div>
            <h2>Writing feedback</h2>
            <FeedbackList
              diagnostics={diagnostics}
              text={source}
              checking={!measured?.current}
              notices={surface === "more" ? notice("feedback") : undefined}
              onJump={(d) => jump(d, diagnosticBase.current)}
              onDismiss={(items) => feedback.current?.dismiss(items)}
              onPropose={propose}
            />
            {alts.length > 0 && (
              <>
                <h2>Alternatives</h2>
                <section className="alt-summary" aria-label="Alternatives">
                  <p data-testid="alt-count">
                    {alts.length} {alts.length === 1 ? "alternative" : "alternatives"} in this post
                  </p>
                  <button
                    title="Move the caret to the next alternative; flip it there with ⌥↑ / ⌥↓"
                    onClick={nextAlternative}
                  >
                    Next
                  </button>
                </section>
              </>
            )}
            <h2>Stash</h2>
            <section className="stash" aria-label="Stash">
              <button
                disabled={!hasSelection}
                title={
                  hasSelection
                    ? "Cut the selection into the stash"
                    : "Select text to cut it into the stash"
                }
                onClick={() => stashOp("stash.add", (at) => ({ doc: id, at }))}
              >
                Stash selection
              </button>
              {notice("stash")}
              {stash.length === 0 ? (
                <p className="muted empty-note">
                  Cut text and the versions you do not keep land here, to bring back later.
                </p>
              ) : (
                <ul className="stash-list">
                  {stash.map((item) => (
                    <li className="stash-item" key={item.id}>
                      <p className="stash-text">{item.text}</p>
                      <p className="stash-meta">
                        {(item.reason && REASON[item.reason]) || "Stashed"}{" "}
                        {item.at ? ago(item.at, Date.now()) : ""}
                      </p>
                      <span className="stash-actions">
                        <button
                          title="Insert at the caret"
                          onClick={() =>
                            stashOp("stash.restore", (at) => ({
                              doc: id,
                              item: item.id,
                              at: { ...at, to: at.from },
                            }))
                          }
                        >
                          Insert
                        </button>
                        <button
                          className="quiet"
                          onClick={() =>
                            void transport.current
                              ?.operation("stash.remove", { doc: id, item: item.id })
                              .then(clear("stash"), fail("stash"))
                          }
                        >
                          Remove
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <details className="components">
              <summary>Blog preview and components</summary>
              <p>See this post, components and all, on your blog’s dev server.</p>
              <label className="field">
                <span className="field-label">Preview address</span>
                <input
                  type="url"
                  inputMode="url"
                  value={preview}
                  placeholder={`http://localhost:3000/posts/${id}`}
                  aria-invalid={!!previewHint}
                  aria-describedby="preview-hint"
                  onChange={(e) => setPreview(e.target.value)}
                />
                {previewHint && (
                  <span className="field-hint" id="preview-hint">
                    {previewHint}
                  </span>
                )}
              </label>
              {/^https?:\/\//.test(previewUrl) && (
                <p>
                  <a href={previewUrl} target="_blank" rel="noreferrer">
                    Open the blog preview
                  </a>
                </p>
              )}
              {Array.isArray(previewDiagnostics) && previewDiagnostics.length > 0 && (
                <div className="preview-diagnostics">
                  <p>The last component rebuild reported:</p>
                  <ul>
                    {previewDiagnostics.map((d: unknown, i) => (
                      <li key={i}>
                        {d && typeof d === "object" && "message" in d
                          ? String(d.message)
                          : JSON.stringify(d)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <h3>Components in this post</h3>
              {inspection?.blocks.length ? (
                inspection.blocks.map((block, i) => (
                  <article className="chip" key={i}>
                    <strong>
                      &lt;{block.tag} /&gt; @{block.version}
                    </strong>
                    <pre>{JSON.stringify(block.props, null, 2)}</pre>
                    <p>{block.validation}</p>
                  </article>
                ))
              ) : (
                <p className="muted">No components used yet.</p>
              )}
              <h3>Dependencies</h3>
              <pre data-testid="deps">{JSON.stringify(inspection?.deps, null, 2)}</pre>
              {panels}
            </details>
            <details className="developer-actions" hidden={zen}>
              <summary>Developer actions</summary>
              <form onSubmit={(event) => void action(event)}>
                <label>
                  Action{" "}
                  <select name="operation" aria-label="Action">
                    {[
                      ["doc.create", "Create post"],
                      ["doc.list", "List posts"],
                      ["doc.read", "Read post"],
                      ["doc.apply", "Apply text"],
                      ["alt.propose", "Propose alternative"],
                      ["alt.flip", "Flip alternative"],
                      ["alt.resolve", "Keep alternative"],
                      ["stash.list", "List stash"],
                      ["stash.remove", "Remove stash entry"],
                      ["component.create", "Create component"],
                      ["component.read", "Read component"],
                      ["component.write", "Write component files"],
                      ["deps.add", "Add dependency"],
                      ["export", "Export preview"],
                    ].map(([name, label]) => (
                      <option key={name} value={name}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Input (JSON){" "}
                  <textarea name="input" defaultValue={JSON.stringify({ slug: "new-post" })} />
                </label>
                <button>Run action</button>
              </form>
              {notice("action")}
              {result !== undefined && (
                <pre aria-label="Action result">{JSON.stringify(result, null, 2)}</pre>
              )}
            </details>
          </section>
        }
        <footer className="writing-line" aria-label="Writing controls">
          <a className="back" href="/" hidden={!showSummary}>
            <svg viewBox="0 0 12 12" aria-hidden="true" width="12" height="12">
              <path
                d="M7.5 2.5 4 6l3.5 3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>{" "}
            All posts
          </a>
          <span
            data-testid="word-count"
            className={`${over > 0 ? "words over" : "words"}${showSummary ? "" : " sr-only"}`}
            title={over > 0 ? `${over} words over the ${budget}-word budget` : undefined}
          >
            {budget ? `${words} / ${budget} words` : `${words} words`}
          </span>
          <p role="status" className={showSummary ? undefined : "sr-only"}>
            {status}
          </p>
          {surface === "comments" ? (
            <div className="reply-line" ref={setReplyLine} />
          ) : surface === "review" ? (
            <ReviewLine
              diagnostics={diagnostics}
              text={source}
              checking={!measured?.current}
              onCurrent={reviewCurrent}
              onDismiss={(items) => feedback.current?.dismiss(items)}
              onDim={dimNote}
              onPropose={propose}
              onAll={() => setSurface("more")}
              onDone={closeChrome}
            />
          ) : surface === "rest" && contextualAlt ? (
            <>
              <strong className="line-label">
                {sliderScope(source.slice(contextualAlt.from, contextualAlt.to))}
              </strong>
              <span>
                <b>{contextualAlt.active + 1}</b> of {contextualAlt.count}
              </span>
              <span className="line-space" />
              <button
                aria-label="Previous version"
                onClick={() =>
                  transport.current &&
                  altOperation(transport.current, contextualAlt.id, "prev").then(
                    clear("alternative"),
                    fail("alternative"),
                  )
                }
              >
                <kbd>⌥↑</kbd>
              </button>
              <button
                aria-label="Next version"
                onClick={() =>
                  transport.current &&
                  altOperation(transport.current, contextualAlt.id, "next").then(
                    clear("alternative"),
                    fail("alternative"),
                  )
                }
              >
                <kbd>⌥↓</kbd> flip
              </button>
              <button
                aria-label="Keep"
                onClick={() =>
                  transport.current &&
                  altOperation(transport.current, contextualAlt.id, "keep").then(
                    clear("alternative"),
                    fail("alternative"),
                  )
                }
              >
                <kbd>⌘⏎</kbd> keep
              </button>
              {writingVersion ? (
                <span>
                  <kbd>↵</kbd> add
                </span>
              ) : (
                <button
                  onClick={() => editorView.current && writeAnotherVersion(editorView.current)}
                >
                  <kbd>tab</kbd> write another
                </button>
              )}
            </>
          ) : surface === "rest" && hasSelection ? (
            <>
              <strong className="line-label">
                {selectionWords} {selectionWords === 1 ? "word" : "words"} selected
              </strong>
              <span className="line-space" />
              <button
                onClick={() => {
                  const v = editorView.current;
                  if (v) {
                    v.dispatch({ selection: { anchor: v.state.selection.main.head } });
                    v.focus();
                  }
                }}
              >
                <kbd>esc</kbd>
              </button>
            </>
          ) : (
            <>
              <span className="line-space" />
              <button onClick={() => selectSurface("review")}>Review</button>
              <button onClick={() => selectSurface("comments")}>
                Comments{" "}
                {threads.length > 0 && (
                  <b>{threads.filter((t) => t.state !== "resolved").length}</b>
                )}
              </button>
              <ShareButton
                session={session}
                open={surface === "share"}
                onToggle={() => selectSurface(surface === "share" ? "rest" : "share")}
              />
              <button
                aria-expanded={surface === "more"}
                onClick={() => selectSurface(surface === "more" ? "rest" : "more")}
              >
                More
              </button>
            </>
          )}
        </footer>
      </div>
    </main>
  );
}
