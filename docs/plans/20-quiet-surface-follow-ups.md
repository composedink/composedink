# Plan 20 — Quiet surface follow-ups

**Depends on:** 19. Paths are composedink-relative.

**Goal:** close the four items plan 19 left open: a flip racing Keep on another device loses text, the version slot's focus ring leaves the glass, zen ignores the pointer, and the writing model can only be asked about a fresh selection.

**Files:** `packages/core/src/model/{alternatives,stash,normalize,inverse}.ts`, `packages/core/src/{rewrite.ts,ops/registry.ts}`, `apps/cli/src/main.ts`, `apps/web/src/{PostEditor.tsx,Shortcuts.tsx,useQuietChrome.ts,style.css}`, `apps/web/src/editor/{alternative-widget,rewrite}.ts`, their tests, `docs/design/composed.md`.

### Tasks

- [x] 1. A flip keeps a copy of the text it moves out of the prose where a concurrent removal or flip cannot replace it.
- [x] 2. `alt.rewrite` takes an alternative and adds the model's versions to it; `⌘⇧R` does this from the cursor, the slider and the version slot.
- [x] 3. The version slot and its focus ring stay inside the slider's glass.
- [x] 4. Pointer movement wakes the line in zen.

### Decisions

| Decision                                                                                                                                                                             | Why                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A flip writes the text it parks to `altParked` under a fresh key, and the parked version carries that key                                                                            | The entry is one map key, so a Keep or flip from another device replaces it whole. A key no other device has read cannot be retired by them.            |
| Showing a version, or removing its alternative, retires the version's record                                                                                                         | The reader has taken over the text: it is in the prose or the stash. Live records stay bounded by the number of versions.                               |
| A flip never reuses a record, even for unchanged text                                                                                                                                | A device that saw the version showing retires its record when it keeps the alternative; a concurrent flip away needs a record that device has not seen. |
| A parked copy the entry does not hold is a further version when its text is new, backs an unbacked version with the same text, and is otherwise spare until the next flip or removal | Two devices flipping away from the same text park it twice; only a revision typed on one of them is new.                                                |
| The showing version no longer carries an added version's key; the flip flags it used                                                                                                 | One rule for every version: a key names a record of parked text. Undo of `alt.add` is refused once the version is used.                                 |
| `alt.rewrite` takes `at` or `alt`, not a second operation                                                                                                                            | Same provider call, receipt and cancellation; only the place the versions land differs.                                                                 |
| The provider is told the alternative's other versions and a repeat is a `ProviderFailed`                                                                                             | Asking again must add something; a silent no-op reads as a failure.                                                                                     |
| Versions returned for an alternative that was kept meanwhile go to the stash as `detached`                                                                                           | The same rule a proposal follows when its range is deleted.                                                                                             |
| Zen keeps its hidden marks and controls; the line wakes like everywhere else                                                                                                         | The owner asked for it. Without it a pointer-only writer cannot leave zen.                                                                              |

### Implementation log

### 2026-12-05

- Reproduced the Keep race in `packages/core/tests/flip-race.test.ts`: with the Keep winning, the text the flip moved away from was in neither the prose, the alternative nor the stash, for Keep-and-stash and Keep-and-ghost. The same tests showed two more losses on `a4a236b`: a revision typed before a flip that loses to another device's flip, and a version one device showed and left while a second device flipped and a third kept.
- All three pass with `altParked`. Removal, absorb, dissolve and repair release what they read, so a Keep on the device that flipped leaves no orphan. Undo of a flip restores the released records with the entry.
- Undoing a flip is a flip back, so its inverse also parks: when the version it puts away has no record, the inverse writes one. Without it, a Keep on a device that had seen the flip but not the undo lost that version.
- A build at `a4a236b` reads these documents: parked versions carry a `key` it ignores. Its Keep does not release `altParked`, so this build then lists those copies in the stash. Its flip keeps the old key on re-parked text.
- `alt.rewrite` with `alt` is covered through the operation, the real CLI and MCP, and the studio (`rewrite.spec.ts`: from the cursor, from the slot with a draft kept, from the line). A selection that exactly covers an alternative now adds to it instead of absorbing it.
- The slot was 18px wider than the slider (content-box width plus padding) and its ring sat 2px outside. It is border-box with the ring inset; `alternatives-inplace.spec.ts` measures the ring against the glass.
- `quiet-surface.spec.ts` now expects the line at full opacity after pointer movement in zen, hidden again on typing, and leaves zen through More.
- Two independent reviews of the storage each reproduced one more loss, both fixed with their reproductions as tests. A flip released a spare copy whose matching version named a record another device had already released; a version now keeps its key only while the record exists, so the spare copy backs it instead. Repair released the record of a version whose `text` field was missing, having stashed nothing; it now releases only what it stashed.
- Both reviews also reported that two flips in a row cannot both be undone: the second undo is refused because the first rewrote the entry's cursors. This predates plan 19 and is unchanged.
