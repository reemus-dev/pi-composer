# Pi 1.10.0 · Editor and delivery boundaries

The [editor design](design.md) describes the intended behavior. This guide
records the architecture and the Pi constraints behind it. Source references are
relative to `node_modules/@earendil-works/`.

## Pi compatibility

Develop and test against the pinned Pi version. Document the tested version in
the README without restricting which versions users can run.

- Check for required functionality rather than specific Pi versions.
- Skip optional operations when an API is unavailable and doing so is
  straightforward.
- Prefer simple, practical safeguards over compatibility layers, speculative
  fallbacks or version-specific implementations.
- Accept that other Pi versions and extensions may introduce incompatibilities.
  Address concrete problems on their merits.

Compatibility with every Pi release or extension combination is not a goal.

### Upgrading Pi

Run `mise run check`, then use synthetic sessions to verify behavior that
Composer's tests assume Pi provides:

- **Queue:** Queue a follow-up before a steering message with the same caption
  but a different image. Leave a third image in the draft. Verify Pi still reads
  and replaces the draft synchronously, steering first. Try `Alt+↑` and `Esc`
  separately. Only `Esc` should stop generation. Check each returned image
  against its message after resubmission.
- **Saved images:** Change or remove the source files, reopen the session and
  recall through History and `/tree`. Verify Pi's saved pixels survive. Check
  omission and resize notes so missing images can't shift later references.
- **History:** Check session directory names and JSONL entries. Send a quoted
  template while idle and queued. After reopening, recover both invocations with
  their original spacing. Check that directory cycling restores the draft and
  Project search excludes sibling worktrees.

## Editor architecture

```text
Pi actions and callbacks ⇄ Composer editor ⇄ Draft and edit history
                                │                 │
                                └── Layout ◀──────┘
                                     Rows, cursor and click targets
```

**Draft.** Keep one ordered sequence of text, collapsed pastes, images and
missing images. Store the content, not the display labels. Derive numbers in
reading order. A cursor can sit between text graphemes (whole characters such as
`👩‍💻`) or on either side of a chip, never inside one. Replace a range of this
sequence for typing, deletion, completion, paste, restore and recall. Undo and
Redo restore the draft, cursor and any stash change together. Share immutable
image data across snapshots.

**Layout.** Map draft positions to terminal cells once per layout. Use that map
for wrapping, vertical movement, rendering and clicks. A single placeholder
character in Pi's buffer would occupy fewer cells than its rendered label, so
clicks and movement would disagree with the screen. Pi's own segmentation,
layout, cursor setter and undo stack are private. Native Undo tracks pastes but
not images or the stash. In a probe, a literal copy of `[paste #1 +12 lines]`
expanded along with the real paste. See
`pi-tui/dist/components/editor.d.ts:33–146` and
`pi-tui/dist/components/editor.js:492–550,883–918,1755–1769`.

**Editor.** Extend `CustomEditor` for Pi's app callbacks, border hooks, embedded
working status and Presentable's focus checks. Route configured keys to Pi's
handlers or to draft edits. Preserve Pi's shortcut priority. Read handlers at
use time because Pi installs them after construction. Passing unhandled editing
keys to `super.handleInput()` would edit a second buffer. See
`pi-coding-agent/dist/modes/interactive/components/custom-editor.js:62–132` and
`pi-coding-agent/dist/modes/interactive/interactive-mode.js:2401–2452`.

**Shortcuts.** Pi keeps valid custom keys in `getUserBindings()` but only
resolves its own action IDs. Check Composer's bindings at dispatch, not when
creating the editor. Pi reloads the keybindings after `session_start` installs
the new editor. See `pi-tui/dist/keybindings.js:156–220` and
`pi-coding-agent/dist/modes/interactive/interactive-mode.js:5666–5669`.

**Autocomplete.** Use Pi's provider and `SelectList`. Give the provider plain
lines and cursor coordinates. Apply a result only to the draft and cursor it
came from, and only when the change maps to an unambiguous text edit. Report
menu visibility through `isShowingAutocomplete()` and `capturesViewportInput` so
Presentable and fullscreen navigation defer to the menu. See
`pi-tui/dist/autocomplete.d.ts:17–29` and `pi-tui/dist/tui-alt-screen.js:486`.

## Text handoffs

- **Editor reads:** `getText()` exposes unstyled labels. `getExpandedText()`
  expands real pastes. Keep generated paths out of ordinary reads. Treat
  incoming text as literal unless a known handoff identifies the original
  attachments.
- **Submit:** Use `submitDraft()` for both normal and follow-up submissions.
  Prepare the draft before clearing anything. Pass it through Pi's normal submit
  or follow-up handler. Expose the outgoing text only on follow-up's first
  expanded read. `/reload` and other commands can synchronously read the cleared
  draft to initialize a replacement editor. For rich prompts, use `input` to
  supply numbered paths and matching image blocks. Native Enter clears the
  editor and undo stack before `onSubmit`, while follow-up reads expanded text
  and clears separately. An `input` hook alone is too late to preserve a draft
  on preparation failure. See `pi-tui/dist/components/editor.js:1121–1134` and
  `pi-coding-agent/dist/modes/interactive/interactive-mode.js:3894–3923`.
- **Slash commands:** Pi dispatches extension commands before `input`, then
  expands skills and prompt templates after it. `getCommands()` omits built-ins.
  Check `setupEditorSubmitHandler` against the reserved names in `message.ts` on
  Pi upgrades. Skills keep their argument. Templates can omit or reorder
  arguments. Substitute a single whole-message slot before generating the path
  list. Otherwise pass the original invocation with inline paths through the
  text submission route. A receipt would leak to commands that bypass `input`.
  Keep command files separate from clipboard and prompt snapshots because
  `/export` can overwrite its argument. See `pi-coding-agent/dist/`:
  `core/agent-session.js:1748–1756,1792–1807,1842–1853`,
  `core/prompt-templates.js` and
  `modes/interactive/interactive-mode.js:5705–5747`.
- **External editor:** Pi writes expanded text to `prompt.md`. On a successful
  exit it strips one final newline before calling `setText`, even if the editor
  didn't write the file. Supply that extra newline. On failure Pi skips
  `setText` and the action returns no promise. Scope the import to the async
  action so an unrelated write can't consume it. Pi restarts input before
  drawing the returned draft. Ignore submit or confirm during import and for the
  first 150 ms after drawing it, unless another action intervenes. This
  mitigates a second Return after `:wq`, not arbitrary terminal type-ahead. See
  `interactive-mode.js:4010–4030` and `external-editor.js:6–43` in
  `pi-coding-agent/dist/modes/interactive/`.
- **Omitted images:** Given an unsupported image then a valid PNG, Pi's
  normalizer kept only the second and returned an unnumbered omission note.
  Never pair surviving blocks with earlier chips by position after an omission.
  See `pi-coding-agent/dist/core/agent-session.js:1710–1727,1967–1980`.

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

When a compaction flush fails, Pi restores the whole original batch, even if
some input hooks already ran. A delayed queue operation can leave both raw and
transformed text for one receipt. Restore that draft once. On an uncertain
retry, return the draft for review instead of silently dropping or resending it.
Pi's pending count excludes the compaction queue. See
`interactive-mode.js:4176–4241` and `agent-session.js:2116–2118`.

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

## History and navigation

- **Editor replacement:** Pi copies only expanded text via the default editor.
  Recover a structured draft only when the text and destination match. Reload
  also replaces the module, not the TUI. Pass the stash, recent input and
  receipts through a one-use symbol on the TUI only for the same session. See
  `interactive-mode.js:2083–2103,2401–2459,5625–5666` and
  `agent-session.js:3159–3195`.
- **`/fork`:** For a fork before a user entry, Pi passes the entry ID to the old
  session, then replaces the extension instance. The selected entry isn't in the
  new branch. Transfer the draft only on confirmed fork shutdown, keyed by TUI
  and destination file. Pi copies the old editor text during installation before
  writing the selected text, which can be empty. See
  `pi-coding-agent/dist/core/agent-session-runtime.js:193–269` and
  `pi-coding-agent/dist/modes/interactive/interactive-mode.js:2401–2422,4844–4852`.
- **`/tree`:** In a probe with identical sibling captions, the two
  `session_before_tree.preparation.targetId` values resolved to different
  recorded PNGs. Both navigations returned the same leaf and editor text.
  Capture the target before navigation. Allow for cancellation and check the
  draft before applying it. Pi skips a text write for an image-only result. See
  `pi-coding-agent/dist/core/agent-session.js:3433–3484,3558–3568` and
  `pi-coding-agent/dist/modes/interactive/interactive-mode.js:4965–4975`.
- **Original prompts:** Pi emits `input` before expansion. A compaction flush
  can emit several inputs without a streaming mode before `before_agent_start`
  fires for the first prompt. Never attribute that expansion to the last input.
  Match templates with Pi's `dist/core/prompt-templates.js` when available.
  Never use this private helper to change what Pi sends. At `message_start`,
  save the invocation as a custom entry in the session, not a model message. Use
  it only for its direct child with matching timestamp and text digest. Recover
  the images from that child, never from the metadata.
- **Arrow history:** `getBranch()` walks a branch, while `getEntries()` includes
  earlier branches. Deduplicate the editable prompts, not Pi's rendered labels.
  Keep exact entry lookup for `/tree`. Pi calls `addToHistory` synchronously for
  submitted input and also replays it while building the transcript. Recall the
  original draft from the submit callback, never a generated receipt. Each
  inline-path submission gets fresh filenames. While the draft remains in recent
  history, both `↑` and `Alt+Shift+↑` skip one exact text match per send in the
  current session, including queued input for directory cycling. Keep later
  literal copies and saved messages in other sessions. See
  `interactive-mode.js:2882–2920,3407,3894–3924,4157–4160` and
  `pi-tui/dist/components/editor.js:312–369` and
  `pi-coding-agent/dist/core/session-manager.js:1103–1112,1143–1149`.
- **Search:** Don't use `SessionManager.open()` for read-only search. It can
  initialize empty files or rewrite older formats. Directory-based listing is
  not checkout-wide search. A session can receive new messages long after its
  creation. Scan before choosing the newest project prompt. Reuse unchanged
  sessions in memory and read saved image bytes only for the selected result
  after discovery. See
  `pi-coding-agent/dist/core/session-manager.js:687–705,739–745,1367–1386,1495–1536`.
- **Picker:** Render History in the editor. A centered overlay floats over the
  transcript. Closing a non-overlay `ui.custom` restores expanded text with
  `setText`. Compare the original text before normalizing it or tabs and CRLF
  can flatten a structured draft. See
  `pi-coding-agent/dist/modes/interactive/interactive-mode.js:2489–2540`.
