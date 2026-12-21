# Composer · Editor behavior and review cases

```text
Type, paste or drop ──┐
Retrieve queued input ├──▶ Editable draft ──▶ Send to Pi
Recall a message ─────┘         │
                                └── Text, collapsed pastes and images
```

## Write · Layout, focus and long pastes

**Writing area:** Keep the terminal background plain. Use two distinct,
theme-colored horizontal rules to separate the draft from the conversation. Keep
emphasis on the cursor and inline chips, without tinting the draft or the
current line.

**Layout example** (standard symbols):

```text
── Working… ─────────── paste again to expand ─── ↩  ▽  ◔ ──
Compare [▧ 1] with [▧ 2].
Here is the failing run: [≡ +42 lines]
──────────────────────────────────────────────── ↓ Latest ──
```

- **Idle:** Use no more rows than Pi's idle editor. Use the active theme, quiet
  labels and a clear cursor.
- **Click to edit:** Keep the view steady when clicking the cursor's current
  screen row. Center a different row near an edge with hidden text as far as the
  draft allows. Arrow keys scroll only as needed to keep the cursor visible.
- **Drag selection:** Add no prompt prefix, padding or side borders to draft
  rows. Keep the user's indentation. Handle buttons on click, never on a drag.
  Hold a vertical drag at either edge to scroll the draft or History preview.
  Keep the selection anchored in the text and leave the editing cursor in place.
- **Borders:** Keep Pi's thinking-level and Bash-mode colors.
- **Top border:** Preserve Pi's working indicator on the left and hidden-line
  count in the center. Fit actions on the right, then a temporary hint in the
  remaining space. Omit what won't fit without adding a row or moving text.
- **Bottom border:** Keep Pi's overflow count. Otherwise leave the full rule
  free for Presentable's inspection hints, copy actions and `↓ Latest`.

### Keyboard priority

1. **Pi first:** Questions, permissions, dialogs and autocomplete take priority.
2. **During Presentable inspection:** Arrow keys and Enter act on the
   transcript. Esc returns to editing without stopping the agent, retrieving
   queued input or sending the draft.
3. **While writing:** Preserve Pi's editing, commands, external editor and
   configured keys. The
   [shortcut reference](../../README.md#shortcuts-and-commands) lists Composer's
   defaults and optional bindings. Defer to Pi and other extensions when keys
   overlap.

### Top-right actions

Keep History four cells from the right edge, even in an empty draft. Add Stash
or Restore, Redo, Undo and Review attachments to its left as they become
available. Each target includes the blank cell on either side of its icon.

```text
Empty                   ───────────────── ◔ ──
Writing with edits      ─────────── ↩  ▽  ◔ ──
After one Undo          ──────── ↩  ↪  ▽  ◔ ──
Possible image paths    ──────── ◫  ↩  ▽  ◔ ──
Draft just stashed      ─────────── ↩  △  ◔ ──
Cleared                 ────────────── ↩  ◔ ──
```

- **Glyphs:** Prefer Unicode symbols that look centered and similarly sized in
  common monospace fonts. A one-cell width alone doesn't guarantee alignment.
  Follow the [icon style setting](../../README.md#icon-style). Pi 1.10 can't
  report the active font. Don't guess from the terminal name.
- **Color:** Leave the toolbar background plain. Mute Undo, Redo, Stash and
  History. Accent Restore and Review attachments. The icon shape must
  distinguish actions without color.
- **Hover, when supported:** Change the fill and brighten the icon only in the
  three target cells. Show the action's name to the left of the controls. Use
  `Append stashed draft` for Restore in a nonempty draft and `Undo clear` after
  clearing a draft. The label temporarily replaces any paste hint. Omit it if it
  won't fit. Moving the pointer shouldn't end the repeat-paste offer.

- **Stash:** With a nonempty draft and no stash, set the whole draft aside in
  memory for this session, including across `/reload`. Keep the cursor,
  collapsed pastes and images. Don't carry the stash to another session.
- **Restore:** While a draft is stashed, the same button restores it. Return to
  the saved cursor in an empty editor. Otherwise append a new paragraph at the
  end without moving the current cursor. Consume the stash only on success. One
  Undo restores both the previous draft and the stash. Sending a message never
  triggers restore.
- **Undo and Redo:** Show each button when its action is available. Restore the
  draft, cursor, chip selection and stash together. A new edit clears Redo.
  Moving the cursor or cycling back to the original draft preserves it. After
  Pi's clear shortcut (`Ctrl+C` by default) clears the draft, one Undo restores
  it and leaves the stash alone. Copying a selection must not clear the draft.
  There is no Clear button.

### Inline chips · Images and collapsed pastes

Use **bold text on a subtle fill** for the whole chip, including its brackets.
Use theme colors. Add no padding or decorative characters. Leave lookalikes that
the user typed or pasted in ordinary text. Clicking or moving onto a chip
selects it. Invert the whole label. Backspace and Delete both remove the
selected chip. Typing inserts before it and leaves an ordinary caret, so
Backspace removes what you just typed.

When a pasted image would touch another image, insert a real space between them.
Keep existing whitespace. You can click the space, type, add a line break or
delete it. If you delete it, the chips touch. Copy and send exactly the spacing
in the draft.

### Long pastes

Collapse a paste if it exceeds **10 lines** or **1,000 characters**. Show the
line count (`[≡ +42 lines]`) or, for 10 lines or fewer, the character count
(`[≡ +1250 chars]`). Only the next action matters, not how much time passes.

```text
Paste A, then B    [≡ +42 lines] [≡ +18 lines]

Next action ─┬─ Paste identical B ─▶ Expand B in place, no second copy
             └─ Anything else ─────▶ End the offer and hide the hint
```

- **After expansion:** Leave A collapsed and put the cursor at the end of B.
- **After moving the cursor or editing:** Pasting B again inserts a new copy.
- **Submit:** Include each paste's full text once, expanded or not.

## Attach images · Recognition, previews and missing images

### Which inputs attach images?

Composer embeds images only. For other file types, keep the path as text.

| Input                                  | Result                                                      |
| -------------------------------------- | ----------------------------------------------------------- |
| Pi's `app.clipboard.pasteImage`        | Accept clipboard pixels or copied files.                    |
| Paste or drop of local paths only      | Attach supported images in order. Keep other paths as text. |
| Typed path, URL, prose, log or command | Keep the input literal.                                     |
| Typed or pasted `[Image 1]`            | Keep the label literal. It attaches nothing.                |

Accept batches and paths with spaces. Automatically attach up to six distinct
image paths and 50 MiB per batch. For larger drops, keep the paths as text,
cancel any waiting Enter and offer review. Limit a confirmed selection to 50
MiB. After converting a batch of paths, **one Undo** restores the original text
of the paste, including paths that became images.

### External editing

Open Pi's configured editor with expanded pastes and Markdown links to attached
images. Keep literal paths distinct from those links. Moving or duplicating a
link moves or repeats the captured image. Removing the link removes that
reference. Review a replacement path instead of silently reading new pixels.

On return, keep uniquely identifiable unchanged pastes collapsed. Leave edited
or ambiguous blocks expanded. Preserve the exact draft and cursor on a no-op.
One Undo reverses the entire edit. Never submit on return.

### Review image paths

When returning from an external editor, review newly added local image paths.
Restore known attachments automatically and leave unchanged literal paths alone.
Show the review button for likely image paths without reading their files or
taking focus. Click it or use the configured shortcut to scan the current draft,
including collapsed pastes. If no local images match, say so. One checklist row
controls all mentions of a path. Read full images only for the focused preview
and confirmed selections. Reject files that changed during review. Keep the
review open on error so the user can revise the selection.

- **Layout:** Show a scrollable checklist beside one large preview. Stack them
  in narrow terminals. Keep `Select all` above `Deselect all`, both fixed above
  the scrolling list. Keep the focused path and actions visible.
- **Controls:** Start with all candidates selected. Use one vertical sequence
  for both actions and the list. Up/Down move focus, Home/End jump to the first
  or last item, and Space or a click activates the focused action or toggles a
  file. Moving focus updates the preview without changing the selection.
- **Confirmation:** Explain that selected images go to the agent as attachments
  and unselected paths remain text. `Enter Continue` applies the choices without
  sending. `Esc twice · Keep all as paths` does the same with none selected. Any
  intervening key or click resets the first Esc. Neither action removes an
  existing attachment.

### Copy and paste

Use the same clipboard format for **History Copy** and **dragging across the
draft or History preview** in fullscreen Pi. Respect Pi's copy-on-select
setting. Copy whole chips, expand collapsed pastes and preserve the original
line breaks, not the screen wrapping.

```text
Selected in Composer    Compare [▧ 1] with this.
Clipboard               Compare /…/copy-….png with this.
Paste in Composer       Compare [▧ 1] with this.
```

Each image becomes a bare path to a private temporary copy of its captured
pixels. Ordinary Paste restores those images inline, even in another local
session. Only Composer's copy paths have this meaning inside prose. Show a
missing chip if a copy disappeared or changed. Undo restores the literal text in
that case. For intact copies, one Undo removes the entire pasted selection.

### Edit and preview

Capture the pixels **when attached**. Show `[▧ N]` in the draft and History
preview. Use `[Image N]` in plain editor reads and prompts with image blocks.

| Action                   | Result                                     |
| ------------------------ | ------------------------------------------ |
| Move across a chip       | Treat it as one unit.                      |
| Click anywhere on a chip | Place the cursor on it.                    |
| Cursor on a chip         | Show one bounded preview above the editor. |
| Cursor leaves            | Hide the preview.                          |
| Backspace or Delete      | Remove the whole chip.                     |
| Undo deletion            | Restore the same image.                    |

Let the preview grow upward without moving the edited line. Left-align the
image, preserve its proportions and show it without a frame. Put the caption
**below the image**, immediately above the top border.

```text
Image 2  after.png  ·  1280 × 720
──────────────────────────────────────────────────────
Compare [▧ 1] with [▧ 2].
──────────────────────────────────────────────────────
```

Use the theme accent for the image number and muted text for the filename and
dimensions. Omit the filename if unknown. Shorten long filenames before losing
the number or dimensions. Without graphics, show just the caption in the same
position. A display limitation doesn't block sending.

### Image numbers and identity

**Image numbers are local to each message.** Number distinct images in order of
first reference. Identical captured bytes share a number, even across different
paths. Changed contents at the same path are a different image. Deleting one
reference leaves the others intact. Preserve every reference through editing,
copy, queue retrieval and recall. Renumber when the order changes.

```text
Current draft    Before [▧ 1]   ← original screenshot
Append           After  [▧ 1]   ← revised screenshot
                 ───────────────────────────────────────
Result           Before [▧ 1]

                 After  [▧ 2]
```

### Missing images

If the message should contain an image but Composer can't recover it reliably:

- Show `[missing image 1]` in place using the theme's error color. Keep the word
  `missing` and the number legible even on narrow screens.
- Keep the rest editable. Block sending until the user removes or replaces the
  missing image. On a send attempt, explain the fix above the border:
  `Remove or replace missing image 1 before sending.`
- Never guess from a number, matching prose or today's file at an old path.

## Send · What reaches Pi and what appears in the conversation

### Send pixels and paths when Pi can carry both

Use image blocks for ordinary prompts, `/skill:name` and prompt templates with
one `$@` or `$ARGUMENTS` slot that don't invoke another prompt. Insert the draft
into the slot as written, preserving quotes and spacing.

Send **one image block per distinct image**, in order of first reference.
Repeated references share a number. List each distinct matching source path once
and preserve which reference used which path, even alongside literal labels.

```text
[Image 1] ──┬── Image block ──▶ Pixels for a vision model
            └── Local path ───▶ File for an agent on the same filesystem
```

An agent may have the path but no access to the parent conversation.

- **Matching original file:** Reuse its path only if it still contains the
  attached image.
- **Temporary files:** When a stable copy is needed or no matching source
  remains, reuse one private snapshot per distinct image in
  `pi-composer/images/` under the user's private system temp directory. On
  shared Unix temp storage, use `/tmp/pi-composer-<uid>/images/` so one user
  cannot lock others out. Leave cleanup to the OS. Recall must still work after
  the file disappears.

Generate the numbered list of paths once per submission. Keep it and Pi's
coordinate mapping note in the saved message and model context. In the
conversation, hide the path list and show Pi's full resize note in the theme's
muted color. Leave warnings at normal contrast. Keep generated notes and paths
out of the editable draft.

**If Pi later omits an image**, report the omission.

### Pass inline paths to other slash commands

For built-ins, extensions, other templates and unknown slash names, give Pi what
the user would have typed with paths in place of chips:

```text
Draft   /review Compare [▧ 1] with "[▧ 2]"
To Pi   /review Compare /…/a.png with "/…/b.png"
```

Expand collapsed pastes. Preserve literal labels, paths, spacing and quotes. Use
a fresh private copy per distinct image in the submission. Let Pi and the
command decide how to interpret the text, even if they ignore an argument.

For both delivery methods, keep the draft and explain why if preparation fails.
Keep images out of `!` shell commands.

### Previews after submission

**A thumbnail shows what Pi recorded, not what the model received.**

- **Presentable** builds expandable thumbnails from recorded image blocks, live
  and after reopening. Leave this to Presentable. It also preserves independent
  previews, so adding one can show the same image twice.
- **Stock Pi (design goal):** Offer a compact expandable preview if the recorded
  images can be tied to the exact request without duplicating a preview.
  Otherwise omit it.

Never send a second message to the model just to show a preview.

## Return to a message · Queue, history and branches

| Action                                | Result                                                  |
| ------------------------------------- | ------------------------------------------------------- |
| `Alt+↑`                               | Retrieve queued input while work continues.             |
| `Esc` during generation               | Stop work and retrieve queued input.                    |
| `↑` / `↓`                             | Keep Pi's cursor movement and session history.          |
| `Alt+Shift+↑/↓`                       | Cycle messages from the same working directory.         |
| `/composer-history` or History button | Search Project or All.                                  |
| `/tree`                               | Navigate with Pi and edit the selected user message.    |
| `/fork`                               | Start a branch with the selected message ready to edit. |

Fullscreen Pi uses `Ctrl+↑/↓` to scroll between prompts. Presentable takes
`Ctrl+Alt+↑/↓` for jumps between requests and final replies before the editor
sees those keys. Keep directory cycling distinct from both.

### Restore the editable message

Keep the user's words, including paths they wrote, and restore the attached
images. Remove only identifiable generated path lists and Pi's image processing
notes. Never use a preview or a matching caption as proof of image identity.

- **Queue:** Preserve Pi's native queue retrieval and interruption behavior.
  Restore each message Pi returns with its original attachments. Leave delivery
  decisions to Pi. Start a new edit history at the combined draft. Pi has
  emptied the queue, so Undo must not discard the retrieved messages. If an
  extension rewrites the text but leaves the generated path list, mark the
  unresolved attachments as missing. Don't try to reverse arbitrary extension
  transformations.
- **Directory cycling:** Start anywhere in the draft. Use the exact working
  directory across sessions, not the whole checkout. Include input waiting in
  this session's queue. Put the cursor at the end of each recalled prompt. Stop
  at the oldest prompt without wrapping.
- **Recent input:** Keep up to 20 distinct unrecorded submissions and commands
  in memory. Include them on `↑` so a later send doesn't replace a failed draft.
  Keep shell and extension commands out of cross-session history. Restore chips
  from the original draft when Pi adds a command to recent history. A path alone
  in the queue or a saved message stays text.
- **Both kinds of cycling:** Editing a result ends cycling. Moving past the
  newest entry restores the original draft, including the cursor, collapsed
  pastes and images.
- **`/fork`:** Restore the exact selected message with its recorded images in
  the new session. A cancelled fork leaves the current session alone.
- **`/tree`:** Pi returns the selected message to an empty editor. Leave an
  existing draft untouched. Let Pi handle navigation. Never rewind
  automatically.

## Search and reuse · Project and global recall

### Find a message

Pi's `/tree` already searches the current session and lets people copy prompts
and replies. Use Composer to find and reuse **user messages across sessions**.

- **Project** (default): Search the same Git checkout, including subfolders but
  excluding other worktrees. Outside Git, use the exact working directory.
- **All:** Search across projects.

Focus the search field on open. Type to filter. `Tab` or a click switches
between Project and All without clearing the query. If Project has no matches,
offer to search All. Never widen the search automatically.

### Browse and preview

Dock History directly above the draft. Hide the toolbar and its click targets on
the shared rule. Show only the search cursor and size the panel to its content.
Keep the search field steady as results narrow. Omit the empty draft when
there's nothing to show.

```text
── History ──────────────────────────────────────────────── Project │ All ──
  release▏                                                           2 of 12
────────────────────────────────────────────────────────────────────────────
   18m  Draft release notes       │ Did the release improve load times?
 ›  2h  Did the release…    1 img │ Compare both weeks in [▧ 1].
    4h  Compare release builds    │
────────────────────────────────────────────────────────────────────────────
  Enter Append   Ctrl+R Replace   Ctrl+X Copy   Tab Scope        Esc Close
────────────────────────────────────────────────────────────────────────────
Compare the results.
────────────────────────────────────────────────────────────────────────────
```

- **Wide:** List results on the left and preview the selection on the right.
  **Narrow:** Stack a short list above the preview. **Short:** When neither
  fits, show one result at a time with its position and the total. Reserve room
  for search and actions first. Keep the selection visible across resizes.
- **Results:** Show newest first. Include age, a snippet around the match, image
  count when present and project name in All. Mark the selection with `›` and a
  subtle fill. `↑` / `↓` or a click selects a result without applying it.
- **Preview:** Open near the highlighted match. `PgUp` / `PgDn` or the wheel
  over the preview scrolls through the full message and its recorded images
  without changing the selection. Use the editor's image captions and fallback.

### Load, append, replace or copy

Show clickable actions with their keys in the footer. Label Enter **Load** or
**Append** to match the draft. Only offer Replace when there is a draft.

| Action             | Effect                                                         | History   |
| ------------------ | -------------------------------------------------------------- | --------- |
| `Enter` · Load     | Put the message into the empty editor.                         | Close     |
| `Enter` · Append   | Add a new paragraph at the end, regardless of cursor position. | Close     |
| `Ctrl+R` · Replace | Replace the whole draft.                                       | Close     |
| `Ctrl+X` · Copy    | Copy the message, including its images, to the clipboard.      | Stay open |
| `Esc` · Close      | Return to the unchanged draft and cursor.                      | Close     |

**Copy** preserves the query, selection, preview position and draft. Show
`Copied` on success. Use Pi's configured copy key. With a text selection in the
preview, copy only that selection.

**Load, Append and Replace** include attachments and return focus to the editor.
One Undo (`Ctrl+-` by default on macOS) reverses the entire change. Nothing
submits.

### History source and search results

Use **Pi's saved sessions** as the only durable history. Include messages from
before Composer was installed and from earlier branches.

- **User messages:** Search what people wrote. Exclude identifiable subagent
  instructions, tool output and generated scaffolding.
- **Duplicates:** In search and cycling, show only the newest occurrence per
  working directory. Match exact text and the positions and contents of saved
  images. Keep different screenshots with the same caption separate.
- **Skills and templates:** Recall the original invocation, including quotes and
  spacing. If only expanded text survives, show it without inventing the
  original.
- **Images:** Load from the selected message, even across projects. Pi may have
  resized them. Avoid loading all images up front.

Keep saved prompts, favorites and history editing out of recall. No separate
history log, legacy import, screenshot archive or persistent draft store.

## Integration notes · Pi, Presentable and Rex

Composer replaces `pi-paster` and the history features of `prompt-recall`.
Neither is a dependency.

### Pi 1.10 · Queue recovery

Pi returns **text only**. It puts steering messages first, then follow-ups, then
the existing draft. Keep enough temporary state to restore each message's own
attachments, even when the captions match.

```text
Before retrieval                   Combined draft
Steering    Check [Image 1] (A)    Check [▧ 1] (A)
Follow-up   Check [Image 1] (B)    Check [▧ 2] (B)
Draft       Also  [▧ 1] (C)        Also  [▧ 3] (C)
```

A, B and C represent different screenshots, not text in the draft.

### Presentable · Focus and borders

- **Focus:** Presentable checks `instanceof CustomEditor`. Verify inspection and
  copy controls with Composer loaded. Thumbnail zoom alone can work even when
  Presentable doesn't recognize the editor.
- **Bottom border:** Presentable checks for `─` across the full width before
  adding its hints. A decorated rule won't match.

### Rex Composer · Paste followed by Enter

Preserve ordinary multiline paste followed by Enter. Rex inserts at the cursor,
so it can submit an existing draft along with the paste.

Manual input looks identical. Don't infer intent from timing. Conflict handling,
attachment transfer and acceptance checks need a future coordinated handoff.

## Review cases · What to try and what to check

Use **synthetic sessions**. Run Composer with and without Presentable, live and
reopened, at 54, 80 and 130+ columns in light and dark themes.

### 1. Repeat a long paste

- **Try:** Paste long blocks A and B. Wait, then paste B again without doing
  anything else. Edit the expanded B and submit.
- **Check:** A stays collapsed. Pi receives A once and the edited B once.
- **Compare:** Move the cursor before the third paste. This time the editor
  should contain A and two copies of B.

### 2. Edit a batch of images

- **Try:** Drop two images with spaces in their paths. Click the second, resize,
  delete it and undo. Paste a log mentioning the same files.
- **Check:** The cursor and preview stay on the second chip across resize. Undo
  restores the deleted image. The log stays literal and adds no attachments.
- **Edit the separator:** Paste two screenshots in succession. Delete the space,
  insert text and a newline, then undo. Check the submitted text and cursor.
- **Compare:** Type `[▧ 1]` next to the real chip. Only the attachment gets chip
  styling and a preview. Switch between portrait and landscape images, then try
  without graphics. The caption and edited line stay in place. The attached
  pixels still reach Pi.

### 3. Retrieve identical captions with different screenshots

- **Try:** Queue one steering message and one follow-up. Start a third draft
  with its own image. Retrieve with `Alt+↑`, then try `Esc` in a fresh run. Edit
  and resubmit.
- **Check:** Only `Esc` stops generation. Each message Pi returns keeps its own
  screenshot, as does the existing draft. After resubmission, each image block
  matches its numbered path. Composer adds no turns. Presentable shows one set
  of thumbnails per request, live and reopened.

### 4. Reopen after files change

- **Try:** Change a source file and remove a clipboard temp file. Reopen and
  recall through history and `/tree`. Include a pre-Composer message.
- **Check:** Resubmission uses the pixels Pi saved and readable paths, even
  though the original files changed or disappeared.
- **Compare:** If the saved image itself is missing, the editor shows a missing
  chip and blocks sending.

### 5. Reuse a message with a draft in progress

- **Cycle:** Send A, B, A in one directory and C in a subfolder. From the first
  directory, `Alt+Shift+↑` gives A, B, then stays on B. `Alt+Shift+↓` twice
  returns to the original draft. Repeat after reopening with a template and an
  image.
- **Search:** From a subfolder, Project includes the rest of the checkout but
  excludes sibling worktrees. All includes both.
- **Preview:** Find a match deep in a long prompt. Scroll to an image, then
  resize from split to stacked to one result. The selection stays visible.
- **Copy:** Keep History open at the same match and scroll position. `Esc`
  returns to the original draft and cursor. Paste in a second local session.
  Compare with dragging across the same content in the preview and the draft.
  Only real chips become paths on the clipboard and images on paste.
- **Append:** Press `Enter` to combine two messages that each have an `[▧ 1]`.
  History closes and the editor regains focus. Both images remain distinct. The
  new paragraph goes at the end, not at the cursor.
- **Undo, replace and undo again:** Each Undo restores the original text,
  cursor, collapsed pastes and images. Nothing submits.

### 6. Stash a draft and clear another

- **Try:** Stash a draft with an image and a collapsed paste. Type a second
  draft, clear it with `Ctrl+C`, then click Undo. Restore the stash.
- **Check:** Both buttons were available after clearing. The second draft comes
  back intact and the first appends below it. One Undo puts the first draft back
  in the stash. Send the second draft. Restore the first into the empty editor
  and check the original cursor position.
- **Compare:** Drag across indented and soft-wrapped text. Check the clipboard
  for added spaces, glyphs and line breaks. Copying must not trigger a button.

### 7. Switch between writing and reading

- **Try:** Send a multiline paste followed by Enter as Rex does. With a mixed
  draft, try a native question and external edit. In Presentable, inspect a sent
  image, expand it with Enter and return to editing.
- **Check:** The paste and Enter produce one submission. Inspection neither
  submits nor retrieves input. The draft and cursor stay intact. Copy hints and
  `↓ Latest` fit on the plain bottom rule without adding a row.
