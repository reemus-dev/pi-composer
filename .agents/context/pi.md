# Pi 1.10.0 · Editor and delivery boundaries

The [editor design](design.md) describes the intended behavior. These are
constraints in the installed Pi packages. Source references are relative to
`node_modules/@earendil-works/`. Recheck them when upgrading Pi.

## Attachment recovery from Pi's queue

Use the
[queue behavior in the editor design](design.md#restore-the-editable-message).
Pi can hold text before the extension's `input` hook runs, both during
compaction and when a second submission arrives before the first starts
streaming. Preserve attachment identity before handing text to Pi. See
`pi-coding-agent/dist/modes/interactive/interactive-mode.js:2890–2921,3650–3661,4157–4163`.

On retrieval, Pi joins steering, follow-ups and the expanded draft with blank
lines. Those lines also occur inside prompts. See
`pi-coding-agent/dist/modes/interactive/interactive-mode.js:4101–4156`.

### Why Pi decides which messages to return

Pi keeps two views of pending input: text for the UI and messages with images
for the agent. They don't leave their queues at the same time.

```text
Agent takes message ──▶ Prepares next turn ──▶ message_start
                        ↑                       ↑
                        UI still lists it       Pi removes its text
```

During preparation, retrieval can put the message back in the editor **and** Pi
can still record it. Clearing the queue can't retract a message the agent
already holds. A path or a unique ID can identify the message but can't make
withdrawal atomic.

- `pi-agent-core/dist/agent-loop.js:88–129,188–202` takes queued messages before
  `prepareNextTurn`. `pi-coding-agent/dist/core/agent-session.js:611–614` can
  run compaction there.
- `pi-coding-agent/dist/core/agent-session.js:801–826,1939–1965,2106–2113`
  removes the first matching string at `message_start`, steering first.
  `clearQueue()` returns copies of the UI strings. The extension context exposes
  a pending flag, not an atomic list of withdrawn messages.

### Reproduce the race offline

Use an in-memory SDK session, the built-in faux provider and synthetic PNGs.
Queue follow-up **B** first, then steering **A**, both `Check [Image 1]`. Leave
`Also [Image 1]` in the editor with **C** held separately. Compare retrieval
while the first response streams with retrieval inside
`prepareNextTurnWithContext`, after the agent takes A. Call the native dequeue
handler or the restore method with `abort: true`.

| Observed in the probe     | UI returned | Pi recorded from queue | Next faux request before resubmission |
| ------------------------- | ----------- | ---------------------- | ------------------------------------- |
| Early retrieval           | Both texts  | Neither                | None                                  |
| Early retrieval, abort    | Both texts  | Neither                | None                                  |
| During preparation        | Both texts  | A                      | Included A                            |
| During preparation, abort | Both texts  | A                      | None                                  |

The same race occurred with a lone follow-up. Recording a message does **not**
prove a provider received it. These observations used real queue and editor
methods with a controlled pause, not terminal key dispatch or a timed
compaction. They establish possibility, not frequency.

### Identity and timing are separate problems

A second probe added distinct temporary identifiers to generated path lists in
`input`, then removed them with `message_end`. The identifiers reached `setText`
on retrieval, but not the saved messages or faux requests in these runs. **They
were visible at `message_start`**, when Pi builds the live user card. This is
not a transparent transport. Another extension or a prompt template can also
alter the text.

Rebuilding from retained snapshots after the run preserved the image bytes and
numbered paths on resubmission. The probe didn't verify recovery during an
active turn. Never attach pixels based on a label, path, caption or submission
order.

See
`pi-coding-agent/dist/core/agent-session.js:757–762,827–846,1011–1028,1794–1807`
and
`pi-coding-agent/dist/modes/interactive/interactive-mode.js:3017–3027,3062–3064`.

## Editor handoffs

- **Native controls:** `CustomEditor` supports Pi's shortcuts, autocomplete and
  border hooks. Opt into `embedWorkingStatus`. Pi wires the app actions
  **after** constructing the editor and overwrites matching map entries. See
  `pi-coding-agent/dist/modes/interactive/interactive-mode.js:2401–2452`.
- **Draft identity:** Pi's segmentation, undo and paste maps are private. Native
  undo knows the cursor and collapsed pastes, not Composer's images or stash. In
  the probe, inserting a literal copy of a live `[paste #1 +12 lines]` made both
  expand. Labels can't serve as the draft's source of truth. See
  `pi-tui/dist/components/editor.d.ts:33–80,100–146,221–222` and
  `pi-tui/dist/components/editor.js:883–918,1755–1769`.
- **Submit:** Native Enter expands pastes and clears the editor and undo stack
  before `onSubmit`. Follow-up reads expanded text and clears separately.
  External editing also returns a string. An `input` hook alone is too late to
  preserve a draft on preparation failure. See
  `pi-tui/dist/components/editor.js:1121–1134` and
  `pi-coding-agent/dist/modes/interactive/interactive-mode.js:3894–3923,4010–4036`.
- **Omitted images:** Given an unsupported image then a valid PNG, Pi's
  normalizer kept only the second and returned an unnumbered omission note.
  Never pair surviving blocks with earlier chips by position after an omission.
  See `pi-coding-agent/dist/core/agent-session.js:1710–1727,1967–1980`.

## History and navigation

- **`/tree`:** In a probe with identical sibling captions, the two
  `session_before_tree.preparation.targetId` values resolved to different
  recorded PNGs. Both navigations returned the same leaf and editor text.
  Capture the target before navigation. Allow for cancellation and check the
  draft before applying it. Pi skips a text write for an image-only result. See
  `pi-coding-agent/dist/core/agent-session.js:3433–3484,3558–3568` and
  `pi-coding-agent/dist/modes/interactive/interactive-mode.js:4965–4975`.
- **Arrow history:** Pi deduplicates trimmed strings. Use the session and entry
  together to distinguish messages. `getBranch()` walks a branch, while
  `getEntries()` includes earlier branches. See
  `pi-tui/dist/components/editor.js:312–369` and
  `pi-coding-agent/dist/core/session-manager.js:1103–1112,1143–1149`.
- **Search:** Don't use `SessionManager.open()` for read-only search. It can
  initialize empty files or rewrite older formats. Directory-based listing is
  not checkout-wide search. See
  `pi-coding-agent/dist/core/session-manager.js:687–705,739–745,1367–1386,1495–1536`.
- **Picker:** Closing a non-overlay `ui.custom` restores expanded text with
  `setText`, losing draft state. Overlay close avoids that write. See
  `pi-coding-agent/dist/modes/interactive/interactive-mode.js:2489–2540`.
