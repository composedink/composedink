# Plan 19 — The quiet writing surface

**Depends on:** 18. Paths are composedink-relative.

**Goal:** the page stands alone while typing; alternatives have corner brackets and a frosted vertical slider; selection actions sit at the selection; a single waking line owns review, comments and access to the existing panels. Presentation only: no model containers or operation contracts change. The approved interactive proposal is the visual specification; writing-process.md and composed.md retain the domain contracts.

**Files:** `apps/web/src/{PostEditor,ThreadColumn,Settings}.tsx`, `src/editor/{alternatives,alternative-widget,selection-bar}.ts`, `src/style.css`, affected `apps/web/tests/*.spec.ts`, `apps/web/package.json`, desktop selectors if required, this plan and the index.

### Tasks

- [x] Additive prerequisite authorized by the owner: `alt.add`, registry/CLI/MCP, operation undo and concurrent append tests; separate commit.

- [x] 1. Brackets replace alternative range underlines and gutter dots at every scope; original grey, changed purple.
- [ ] 2. Investigate and prove the glass slider against wrap, resize, scroll and remote changes; implement accessible flipping and Tab/Return authoring.
- [ ] 3. Selection actions appear under the selection endpoint and remain keyboard accessible.
- [ ] 4. Replace header, aids and status bar with the waking 46px line, sequential Review, comments sheet and More; preserve settings writes, shared counts, one Notice and keyboard operations.
- [ ] 5. Remove stash from web UI while preserving core, CLI, MCP and keep semantics.
- [ ] Final gates, eight 1280×800 real-app screenshots, implementation report and open decisions.

### Decisions

| Decision                                                                           | Why                                                                                                                                                                                |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Minimal additive `alt.add` operation (authorized deviation from presentation-only) | Existing `alt.propose` absorbs a stack and stashes its versions; appending must preserve order, original identity, authorship and the current slot. No existing operation changes. |
| Zero-width CodeMirror widget decorations at range boundaries                       | Brackets follow document mapping and wrapping without a gutter or underline.                                                                                                       |
| Prototype split glass above and below a clear live-text gap                        | The editor remains the only renderer of the current passage; no copied text can drift under Loro edits. Must prove before shipping.                                                |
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
