# @composedink/core

Source exports require a TypeScript-aware Node 22.22.3 runtime. Acquire ownership before opening writable documents:

```ts
import { acquire, openStore, authority, bind } from "@composedink/core/node";
const lock = await acquire(home, "inline");
if (lock.kind === "owner") {
  try {
    const run = bind(await authority(await openStore(home)));
    await run("doc.create", { slug: "draft", request: "create-draft" });
  } finally {
    await lock.close();
  }
}
```

A `connect` result supplies the studio socket metadata; use the CLI transport instead of opening another writer. Inline ownership is for short commands. Studio owns long-running previews. `authority.db` holds only the kernel lock. `state.db` indexes store-local receipts, history and intents; `state/receipts` envelopes atomically commit document bytes, results and prepared export effects. A failed durable commit requires restart before further writes. Full-history snapshots retain old bases through compaction. Corrupt committed segments and unexpected outside edits raise RecoveryRequired and preserve the evidence.

List the posts on this home, newest first, as a table or JSON (`doc.list`: `{docs: {id, title,
kind, words, updatedAt}[]}`; the title is the frontmatter `title`, else the slug; words are
prose words, the same count the editor and the `budget` rule use):

```sh
composed list
composed list --json
```

Remove a stash entry for good (idempotent; operation undo restores it):

```sh
composed stash remove draft <item>
```

Run `mise exec -- vp run @composedink/core#durability` for real-process election, kill-point recovery, receipts and historical-base coverage.

Model rewrites use an OpenAI-compatible endpoint. Create `$COMPOSED_HOME/config.json`
(default `~/.composed/config.json`) on this device:

```json
{
  "rewrite": {
    "endpoint": "http://127.0.0.1:11434/v1/chat/completions",
    "model": "llama3.2",
    "timeoutMs": 60000
  }
}
```

This example works with an already-running Ollama server and an installed llama3.2
model. Ollama is optional; tests use a local HTTP double. For a hosted provider,
set its complete `/v1/chat/completions` URL and add `"tokenRef": "COMPOSED_MODEL_TOKEN"`.
Set that environment variable before launching studio or CLI; the config stores only
the reference. Restart studio to change its environment. Endpoint/model are read for
each request. No endpoint, token reference or credential is stored in documents or
export locks. Prompts and provider response/error bodies are not logged by default.

```sh
composed alt add draft <alt-id> --text "Another version."
composed alt rewrite draft --base <base-from-cat-json> --quote 'Selected text.' --count 3
```

Optional `--instruction`, `--nth`, `--view` and `--request` refine the request. Reuse
`--request` after a lost acknowledgement to replay the committed result. Failed or
cancelled requests can retry; use a new request ID for a different payload. The
provider request permits 1–16 versions, a 1 MiB response and a configurable timeout
as resource controls; selected prose has no artificial length limit and is never
trimmed. Responses must contain exactly that many distinct, nonempty strings in a
JSON array. ProviderFailed names the configuration/check needed before retrying.

In studio, select text and press Mod-Shift-R. The pending control cancels before
commit; a completed receipt wins a cancellation race. The original remains version
1/4. Alt-↑/↓ flips; Mod-Enter keeps. Edits continue while the provider waits; deleted
targets go to detached stash. Core embedders may pass an AbortSignal as the fourth
argument to the bound operation function, and the actor's attribution as the fifth.

## Threads and model feedback

Threads are anchored comment conversations stored in the document (`threads`), so they
work offline, from the CLI, MCP and the editor, and merge across devices. A thread opens
on a unique quote of a retained base; its anchors follow the text as it is edited, edge
typing stays outside, and a partial deletion keeps it anchored. When its text is
deleted entirely it becomes `detached`: kept, listed with `from`/`to` null, never
re-anchored. Resolving is a state change; nothing deletes a thread. Threads and
requests never appear in exported MDX or in `doc.read`.

```sh
composed thread open draft --base <base-from-cat-json> --quote 'Selected text.' --text 'Why?'
composed thread reply draft <thread> --text 'Because.'
composed thread resolve draft <thread>
composed thread list draft --state open
```

Who wrote a message comes from the adapter, not an input: studio is
`{kind:"human"}`, the CLI `{kind:"agent",name:"cli"}`, MCP `{kind:"agent",name:"mcp"}`,
model notes `{kind:"agent",name:"model"}`. Attribution grants no capability; direct
edits stay human-only exactly as before.

Model feedback is the rewrite provider's review mode (same `config.json`, transport,
timeout and 1 MiB response budget):

```sh
composed feedback request draft --to model --question 'Is the opening clear?' --request ask-1
composed feedback answers draft <request>
```

Without `--question` the document kind's `questions` (the four seeded defaults) are
asked. A request to the model checks the writing model's configuration first: with none
set up it fails with `ProviderFailed: no writing model is set up on this device; fix: add
rewrite.endpoint and rewrite.model to $COMPOSED_HOME/config.json` and the document is not
touched. Otherwise the request is stored as pending before the provider is called, so
another device sees it. The brief is the clean text (dim excluded), the kind's
reader/medium/budget, the effective ruleset including disabled rules (the model is told
not to raise them), and the questions. The model must answer every question once; its
notes become threads linked to the question and its rewrites become alternatives
through the normal proposal path, attributed to the model. Nothing is inserted into
the prose; accept a rewrite with `alt.flip`/`alt.resolve`. Every quote must resolve
uniquely in the captured clean base, or the request fails with nothing applied. A
failure (provider error, timeout, cancellation, malformed answer, bad quote) reaches the
caller with its fix, and a request addressed only to the model is removed in the same
commit: a request that reached nobody is not a document fact, so it never greets another
device. A request that also names a shared link stays, marked `failed`, because its guests
can still answer. A request still pending when the authority restarts becomes `failed`
instead of calling the provider again. `--request` replays the same request ID after a
lost acknowledgement (a removed request fails again with the same message); duplicate
in-flight calls share one provider call.

### Sharing (P2 contract)

Plan 16 adds the server session (`session.*`, `devices.*`, `sync.now`; see "Server session
and sync" in `apps/server/README.md`). Shared preview links arrive with plan 17; no `share.*`
operation is registered yet. Signed out, `sync.now` and `link:<id>` feedback recipients fail
with `SignInRequired: not signed in to a composed server; fix: composed login <server>`
(naming the stored server when known); `share.*` must refuse the same way, and a signed-out
desktop must show its share control disabled with that fix. Signed in, `link:` recipients
still fail (`UnsupportedRecipient`) until plan 17. Guest attribution
(`{kind:"guest",name,linkId}`) is typed and stored, but no adapter writes as a guest yet.

## Document kinds and rulesets

A kind is device configuration in `$COMPOSED_HOME/kinds/<id>/`: `kind.json`
(`reader`, `medium` phone|screen|web, positive integer `budget`, `frontmatter` and `meta`
placement lists that each name reader/medium/budget exactly once, `export.strip`,
feedback `questions`), `template.mdx` (ordinary MDX, no interpolation) and `rules.json`.
Built-ins `post`, `weekly-update`, `proposal`, `design-doc` and `hellotimber` are copied
there on first use and never overwritten. A document stores only `meta.kind` plus the
kind's meta-placed defaults; creation applies the template and frontmatter defaults once.

```sh
composed kind list
composed kind read proposal                       # {kind, base, files}
composed kind write essay --file rules.json --base <base> < rules.json
composed new post launch --kind proposal
composed doc kind launch design-doc                # changes rules only, never the body
composed rules effective launch                    # {rules, custom, reader, medium, budget, warnings}
```

`base` hashes all three files; a stale base fails with UnknownBase before writing, and
writes commit with the request receipt. A kind this device lacks lints with built-in post
rules and a warning; malformed files fail with InvalidKind naming the file. `rules.json` is
`{extends, rules, custom}`: parents resolve recursively, a child's code replaces the
inherited setting (`false` disables, `{}` enables with defaults) and custom pattern rules
replace by code. Reader, medium and budget read kind defaults, then meta, then frontmatter.
`export.strip` keys leave exported MDX (hellotimber strips all three); import rebases the
outside edit so the source and meta keep them.

`alt.add {doc, alt, text, by}` appends a version without switching the showing slot or writing to the stash. The returned `index` is the append position on that device at commit time. The reader places unfolded appends after the entry's versions, in append-position order with the append ID breaking ties.

Append records store their text independently of the alternative entry. Flips fold known appends into the entry and keep one showing slot. If a concurrent operation removes an alternative before seeing the append, `stash.list` exposes the orphan immediately. Restoring or removing that item marks its append ID as used, so reading the orphan on another replica cannot recreate it.

Undo returns `DetachedTarget` while the append's key is folded into an alternative. The operation is exposed as `alt_add` in MCP.
