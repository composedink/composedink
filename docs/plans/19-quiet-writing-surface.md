# Plan 19 — The quiet writing surface

**Depends on:** 18. Paths are composedink-relative.

**Goal:** the page stands alone while typing; alternatives have corner brackets and a frosted vertical slider; selection actions sit at the selection; a single waking line owns review, comments and access to the existing panels. Presentation, plus one additive operation: `alt.add` and its storage (append records in `altAppends`, used flags in `altAppendsUsed`, an optional `key` on a version). No existing operation contract changes, and documents without appended versions keep their stored shape. The approved interactive proposal is the visual specification; writing-process.md and composed.md retain the domain contracts.

**Files:** `.gitignore`, `apps/web/src/{PostEditor,ThreadColumn,Settings}.tsx`, `src/editor/{alternatives,alternative-widget,selection-bar}.ts`, `src/style.css`, affected `apps/web/tests/*.spec.ts`, `apps/web/package.json`, desktop selectors if required, this plan and the index.

### Tasks

- [x] Additive prerequisite authorized by the owner: `alt.add`, registry/CLI/MCP, operation undo and concurrent append tests; separate commit.

- [x] 1. Brackets replace alternative range underlines and gutter dots at every scope; original grey, changed purple.
- [x] 2. Investigate and prove the glass slider against wrap, resize, scroll and remote changes; implement accessible flipping and Tab/Return authoring.
- [x] 3. Selection actions appear under the selection endpoint and remain keyboard accessible.
- [x] 4. Replace header, aids and status bar with the waking 46px line, sequential Review, comments sheet and More; preserve settings writes, shared counts, one Notice and keyboard operations.
- [x] 5. Remove stash from web UI while preserving core, CLI, MCP and keep semantics.
- [x] Final gates, eight 1280×800 real-app screenshots, implementation report and open decisions.

### Decisions

| Decision                                                                           | Why                                                                                                                                                                                |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Minimal additive `alt.add` operation (authorized deviation from presentation-only) | Existing `alt.propose` absorbs a stack and stashes its versions; appending must preserve order, original identity, authorship and the current slot. No existing operation changes. |
| Zero-width CodeMirror widget decorations at range boundaries                       | Brackets follow document mapping and wrapping without a gutter or underline.                                                                                                       |
| Split glass above and below a clear live-text gap                                  | The editor renders the current passage. The measured gap keeps it sharp through wrap, resize, scroll and Loro changes.                                                             |
| Paragraph ranges retain brackets and shortcuts, with no slider                     | The paragraph slider is not designed.                                                                                                                                              |
| Zen suppresses pointer wake, keyboard focus still reveals controls                 | Required implementation call; owner confirmation remains open.                                                                                                                     |
| Keep and ghost remains a shortcut only                                             | Its visible home is not designed.                                                                                                                                                  |

### Implementation log

### 2026-12-04 — Setup

- Read plan 18 and its implementation log, the authoritative design documents and approved proposal. Branch existed at the unrelated docs commit; moved the clean branch to origin/main with `git reset --keep origin/main`. Installed the repository tools and dependencies using mise.
- The configured sandbox root contains a symlink, preventing process startup; commands use the approved escalated route. The proposal was opened through a read-only local HTTP server because browser automation rejects file URLs.

### 2026-12-04 — Unit 1: brackets

- Replaced gutter dots and the active range underline with two zero-width boundary widgets. Original grey and changed purple follow the existing active slot; no background is drawn at rest. Dim styling is untouched.
- `vp check --fix` passed (254 files); the full recursive test run passed core 36 files / 169 tests and lint 153 tests but stopped at a missing Chromium executable in the web binding test. Installed Chromium with `mise exec -- vp exec playwright install chromium`; rerun web tests passed 6 files / 13 tests. The in-place alternatives e2e passed caret, flip, keyboard, keep/stash and hover/ghost paths with the new brackets. The old tooltip placement assertion allows its text-box inset now that brackets extend the inline box; unit 2 replaces this assertion with slider geometry checks.

### 2026-12-04 — Additive operation authorization

- The owner authorized `alt.add` after inspection proved `alt.propose` cannot preserve a stack when adding a version. Appending writes only to the existing nested LoroList, so two devices can append without replacing their shared list. The new version does not become the showing version, matching the mock.

- Verification: `vp check --fix` passed (255 files); focused core alternatives/capabilities tests passed (3 files / 9 tests), including append/missing-id/undo/two-authority convergence; the CLI list/MCP integration spec passed with real `composed alt add` and `alt_add` calls. No existing alternative operation changed.

### 2026-12-04 — Unit 2: frosted slider

- Chose an accessible overlay owned by a CodeMirror ViewPlugin, measured through `requestMeasure`. Two frosted regions surround a transparent gap whose top and bottom follow the passage's first and last visual lines. The current version is the actual editor text; there is no second renderer. A shared frame, white border, 8px radius and the specified shadow connect the regions. Other versions use the passage font, single-line ellipsis, selectable options and a polite current-version announcement. Tab opens the authoring slot; Return calls `alt.add` without switching; Escape returns to the editor. Arrow keys on options, option clicks and the existing flip/keep/ghost shortcuts work. Reduced motion skips the row animation.
- Ruled out copying the paragraph or a second text layer: either would duplicate syntax/dim/thread rendering and require selection and bidirectional-text reconciliation. CodeMirror layers are accessibility-hidden and unsuitable as the owner of interactive options. The split-glass approach keeps the single live renderer sharp without that synchronization problem. Both regions are measured after wrapping and updates, with ResizeObserver and scroll remeasurement. Geometry never animates the clear gap across live text; only the option rows animate.
- Exported the existing pure `altViews` reader from core and used the local replica immediately after each import. Waiting for the debounced `doc.read` inspection would briefly show old version metadata beside new text after a remote flip. No model mutation or operation contract changed in this unit.
- Geometry evidence: actual document text changes on flip and the panel moves; Tab/Return grows the same stack without changing the sentence or stash; keep stashes the other three versions; narrowing 1280 to 480 expands a multi-line clear gap; a second browser edits inside that sentence and the current option updates; scrolling preserves the gap/text offset. Glass bounds never intersect the clear gap. Screenshots were inspected for single-line and wrapped ranges. These are real Loro/CodeMirror/browser paths, not a mock geometry fixture.
- Verification: `vp check --fix` passed (256 files), web unit tests passed (6 files / 13 tests), web build passed (existing large-chunk warning). Full web e2e reached 14/15 passing; the last, strengthened slider spec initially failed because its native Home key placed the remote caret before the range. Corrected the test to place the DOM selection inside the live range, waited for CodeMirror's selection acknowledgement, and reran it successfully. The multi-sentence rewrite spec now verifies brackets and working flip keys with no slider, as required.
- Open: paragraph/multi-sentence sliders remain off. Keep-and-ghost is retained solely through its shortcut. No paragraph slider or outline mode was introduced.

### 2026-12-04 — Unit 3: selection actions

- Added a CodeMirror tooltip toolbar below the selection head: Write an alternative, Suggest, Dim, Comment and Ask. The writing form uses the existing proposal operation; Suggest and Dim share the exact callbacks used by their shortcuts. Comment and Ask capture/open the existing composers. Escape returns to the document, and Tab from the editor reaches the first action.
- Verification: check/type/lint passed (258 files), web unit tests passed (6 files / 13 tests), the new selection e2e passed endpoint placement, keyboard authoring, unchanged original prose, dim, comment creation and Ask opening; the full existing threads-feedback e2e passed offline open/reply/resolve, anchoring, detachment, reload, model answers, cancellation and zen.

### 2026-12-04 — Unit 4: the page and the waking line

- Removed the editor header, aids column and status bar. The source and bound title occupy a centered prose column. Folded settings and gutter chrome stay out of the page; the protected frontmatter fold and its keyboard path still work. A fixed 46px line wakes on pointer movement and keyboard focus (F6 reaches it), changes to selection/alternative/review/comment context, and disappears during typing. A visible Notice or focus within chrome pins it. Zen suppresses pointer wake. Reduced motion removes fade and option motion.
- Review walks notes one at a time, marks only the current note with the stronger highlight, supports dim/dismiss/proposal/Next, and exposes rule counts. All notes retains the existing grouped feedback view under More. Comments use a fixed sheet with one conversation at a time, filter/navigation, detached comments and jump-to-text; replies and new comment text are entered in the line. Requests, questions, attribution, cancellation and model answers retain their operations. More contains reading settings, kind/warnings, sparkline, shortcuts, zen, session/sign-in, Undo operation, blog preview/components and developer actions. Settings still write through the editor binding and undo with typing. Metadata-only reading fields remain read-only.
- Added focus entry/return for sheets, Escape paths for selection/slider dismissal, and a tooltip viewport that reserves the bottom line. An authoring slot is tied to its alternative id, so hovering a second range cannot retarget its unsent text. Slider errors now use the one Notice beside the line, including failures after a remote removal. Existing `.cm-dim` styling is unchanged.
- Updated the packaged desktop smoke to open More for Sign in. Added `/tmp/` to gitignore for the requested local artifacts. No changes were made in another worktree.
- Verification: check/type/lint passed (260 files), web unit tests passed (6 files / 13 tests), build passed (existing large-chunk warning). The 17 web specifications all passed against the new surface across sequential focused runs and the compatibility run: editor, alternatives, dim, lint, rewrite, kinds/zen, measurements, threads/feedback, session, Share, Home, settings, errors, layout, slider, selection bar and quiet surface. Compatibility failures were old panel/visibility/focus assumptions; the test actions now open More, use the fixed comment sheet, or wait for the editor before waking its line. No behavior test was removed. The expanded slider spec proves draft ownership while another range is hovered.
- Open differences from the proposal: the actual shared body-word count replaces the mock's hard-coded figure; the title remains its bound frontmatter field (body headings can carry brackets, frontmatter proposals are still rejected); components remain MDX source here with their existing blog preview under More. The mock advertises model suggestions inside the version-writing slot, but the existing `alt.rewrite` absorbs overlapping stacks and is unchanged by authorization; suggestions remain selection-based and no non-working slot shortcut hint is shown. A model append contract is a separate open decision. Keep-and-ghost is retained by its shortcut and omitted from visible controls/shortcut listings. Zen's pointer behavior remains the owner's unconfirmed call from the brief.

### 2026-12-04 — Interaction follow-up

- The transparent slider row now passes pointer events through to the real document; only the other options and writing slot accept panel input. The regression test failed without the fix (`elementFromPoint` reached the panel), then passed with it and an actual click focused the editor. All slider wrap/resize/remote/authoring checks still passed.
- Reply drafts are retained by thread id while navigating the single-conversation sheet. Resolving/filtering to the next conversation updates the active text mark, and a closed sheet does not scroll the document when its stored selection changes. The threads e2e now proves independent unsent drafts and the next conversation's active mark; the complete threads/model/cancel/zen run passed. Check/type/lint passed with no warnings.

- The newest caret selection supersedes an older hover, while an open writing slot remains tied to its original stack. Keyboard movement after hovering a second range is covered by the slider e2e. A closed comment sheet now keeps only anchor marks, clearing its active background; the quiet-surface e2e passed this transition.

### 2026-12-05 — Unit 5: stash leaves the web UI

- Removed the Stash panel, selection cut action, entry controls and stash shortcuts in Developer actions. The web client no longer reads the stash for presentation. Keep still resolves through `alt.resolve` with `rest: "stash"`.
- Migrated the original stash specs to prove cut, restore, remove, undo and browser synchronization through the studio API and CLI. They also check that no stash controls appear when an entry exists. The initial boundary check caught a test import from CLI source. The test now connects through the studio WebSocket protocol, and the boundary check passed.
- Matched the comment sheet and inactive comment underline to the proposal, made Suggest and Dim keys visible, and moved pointer wake to the viewport so it works in a wide window's margins. The over-budget spec now edits the Budget field in More and verifies the warning beside the count. The separate settings spec still covers replacing the whole document.
- Removing an alternative remotely clears the active authoring slot and returns focus to the editor. Escape clears unsent text, and the slot input sits outside the accessible options list.
- The pending rewrite control hides while typing and returns when the line wakes. The rewrite and selection specs passed focused rechecks after those last presentation changes, and the refreshed screenshots show the styled selection bar.

### 2026-12-05 — Final verification

- `mise exec -- vp check --fix` passed with no warnings, lint errors or type errors. `mise exec -- vp run -r test` passed all 9 tasks, including 171 core tests and both repository boundary tests.
- `mise exec -- vp run composed-web#e2e` passed all 17 specifications. The slider case verifies geometry through wrapping, resize and scroll, actual text replacement, keyboard authoring, remote edits and remote Keep during a draft. The quiet-surface case verifies pointer and keyboard wake, sequential Review, comments and replies, zen, notices and reduced motion. Focused rewrite and selection rechecks passed after the final presentation adjustments.
- `mise exec -- vp run composed-web#build` passed with the existing chunk-size warning. `mise exec -- vp run composed-desktop#package` passed and bundled the refreshed web assets. `mise exec -- vp run composed-desktop#smoke` passed both the packaged runtime and native GUI checks. The initial native run hit AppleScript error -1700 while accessing the Home link. The final harness evaluates the accessibility list before iterating and targets the Post text field, then verifies that native typing reaches the CLI and persists after relaunch.
- Eight 1280×800 screenshots from the running studio are in `tmp/quiet-shots/`. The screenshots cover rest, wake, word flip, sentence flip, version entry, selection, Review and comments. The chrome text colors range from 4.91:1 to 12.52:1 against the paper. Logs for all gates and the earlier failed attempts are in `tmp/quiet-gates/`.

### 2026-12-05 — Comment sheet and Review follow-up

- The comment sheet contains messages, a focused reply input, and Resolve, Go to text and Send. Return submits and Escape closes the sheet and focuses the editor. The line shows the resting controls with Comments active. The filter and Done stay in the sheet. Send requires a nonblank reply, and a send or resolve failure displays one Notice below the corresponding side of the action row. The browser specs exercise both failure paths and their retries, keyboard and button submissions, and jump-to-text selection.

- Review uses a white card in a CodeMirror view plugin. It measures the range's start and end separately, placing the card 5px below the last visual line and clamping its left edge to the prose column. The card follows scrolling, becomes unavailable offscreen, and gives way to the selection toolbar until the selection collapses. Navigation scrolls the note into view and preserves the document selection.

- The card keeps the existing rule labels and actions, including Propose suggestion when available, and adds a visible Previous button for keyboard and pointer navigation. The ordinal is per rule, and Next and Previous retain the draft-wide note order. The line contains the rule counts and Done, with each count jumping to the first note for that rule. The grouped feedback stays in More. Only the current note has a full warning underline and tinted background. Other Review underlines use 40% of their original color.

- The resumed formatting, lint and type check passed for 261 files. The recursive run stopped with 170 of 171 core tests passing after the revoked-device test received `SyncStopped` instead of `SignInRequired`. The retry also stopped at 170 of 171, this time because the storage-loss recovery test observed no push responses where it expected 409 and 200. The recursive run before the interruption passed all 9 tasks. This follow-up has no core or server changes.

- All six sync tests passed on an isolated rerun. Web e2e passed 17 of 17 specifications, including the wrapped Review geometry and Escape from Reply. The web build passed with the existing chunk-size warning. The desktop package passed 3 of 3 tasks and both the packaged runtime and native GUI smoke tests passed against that package. The gate logs are in `tmp/quiet-gates/`.

- Re-captured and inspected `tmp/quiet-shots/review.png` and `tmp/quiet-shots/comments.png` at 1280×800. The existing version-slot focus outline remains open.

### 2026-12-05 — Review corrections

- Appended versions have independent CRDT keys ordered by their append position and ID. A flip can change the live slot without replacing those keys. Absorb, resolve and dissolve either consume the key or move it to the stash under the same identity. Both replicas can recover an orphan independently and converge on one item. Older alternative entries keep their stored shape, and the existing repair and operation-undo paths still work. The replica tests first reproduced lost appends across five operations and on three replicas. The corrected model passed 20 focused tests, and the CLI/MCP integration passed.

- A selection tooltip keeps its constructor across remote transactions. The browser spec edits a different paragraph from a second page and verifies the draft, focus and submission.

- Leaving the version slot returns keyboard input to the document and retains the draft for that stack. The browser spec types in the document, reopens the draft, and holds an append request open to verify the read-only input. A remote Keep still discards the removed stack's draft.

- A comment sheet keeps its active conversation when another client resolves it. The browser spec verifies the resolved label, focused draft, and delivery to that same thread before navigating away.

- Review maps the current range through edits and retains its controls while lint is pending. The browser spec verifies focus through a remote edit, then checks that focus moves to Done when the card scrolls away or the last note is dismissed.

- Reader and Budget read the live editor text, with kind defaults as the fallback. The browser spec uses consecutive keystrokes and verifies the full values in the form and saved frontmatter.

- The first recursive run caught raw text mutations in the replica test fixture. The fixture now uses the model's text-edit helper. A browser rerun caught the selection test reading the tooltip before CodeMirror had positioned it. The test now waits for the same placement assertion to pass.

- The final sequence passed formatting, lint and types for 261 files, all 9 recursive tasks with 185 core tests, all 17 web e2e specifications, web build, all 3 desktop package tasks and both desktop smoke checks. Neither sync test required a retry. The web build retained its chunk-size warning. Logs are in `tmp/quiet-gates/` with the `fixwave-` prefix.

### 2026-12-05 — Append storage redesign

- An append record keeps its original text under a write-once key. Flip folds the presented versions into the alternative entry with their keys and keeps exactly one showing slot in that entry. A losing entry write leaves any still-unused append available from its record.
- Resolve, absorb and dissolve mark the append keys they can see as used. Resolve with stash keeps moving inactive versions to the movable list. An orphan is derived on read from an unused record whose alternative is absent. Restore and remove set the same used flag, so another replica's read cannot bring the item back. These reads preserve the existing root containers.
- Operation undo rejects deleting an append whose key has been folded into an entry. Undoing a proposal with a later append exposes the orphan immediately. The pre-plan schema still reads a folded append's showing slot, and propose, flip and Keep retain the pre-plan JSON shape on documents without appends.
- When a flip away from the showing text races with Keep and the Keep deletion wins, the losing flip can remove the text from the prose while the deleted entry held the parked copy. The same loss occurs for a base version at `e573f20`. The tests assert parity for this pre-existing race and require the appended version to survive when the flip entry wins.
- The replica and cross-session regressions reproduced nine failures on `ff60493`. The redesigned model passed the focused alternative suite, including independent orphan restore and remove, both merge orders for flip and Keep, and legacy reading.

- A replica probe observed a copy in the prose and an inactive version when two flips raced, and a copy in the prose and the stash when a flip to the append raced with Keep and stash. Each operation writes its own copy. An orphan read performs no write.

- The ordered gates passed formatting, lint and types for 261 files, all 9 recursive tasks with 198 core tests, all 17 web e2e specifications, web build, all 3 desktop package tasks and both desktop smoke checks. No sync retry was needed. Web build retained its chunk-size warning. Logs are in `tmp/quiet-gates/` with the `wave3-` prefix.

- A third review of the storage at `fc8f340` found no lost text. Two follow-ups landed in `c6e6abc`: the repair path marks folded appends used so a repaired alternative stashes each once, and a failed `alt.add` no longer creates the `alts` root. Known and accepted: once any flip folds an append into its alternative, undo of that `alt.add` is refused; a build at `e573f20` that rewrites such a document drops the keys, so this build presents those appends twice. The ordered gates passed on `c6e6abc` with 200 core tests, 17 of 17 web e2e specifications, web build, 3 of 3 desktop package tasks and both desktop smoke checks; the server image built and answered `/healthz`. Logs are in `tmp/ship-gates/`.
