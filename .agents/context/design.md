# Composer · Editor behavior and review cases

```text
Type, paste or drop ──┐
Retrieve queued input ├──▶ Editable draft ──▶ Send to Pi
Recall a message ─────┘         │
                                └── Text, collapsed pastes and images
```

## Write · Layout, focus and long pastes

**Layout example**, not a final visual design:

```text
── Working… ─────────────────────── paste again to expand ──
  Compare [Image 1] with [Image 2].
  Here is the failing run: [paste #1 +42 lines]
──────────────────────────────────────────────── ↓ Latest ──
```

- **Idle:** Use no more rows than Pi's idle editor. Use the active theme, quiet
  labels and a clear cursor.
- **Top border:** Keep Pi's working indicator and hidden-line count. Drop a
  temporary hint before displacing either or adding a row.
- **Bottom border:** Keep Pi's overflow count. Otherwise leave the full rule
  free for Presentable's inspection hints, copy actions and `↓ Latest`.

### Keyboard priority

1. **Pi first:** Questions, permissions, dialogs and autocomplete take priority.
2. **During Presentable inspection:** Arrow keys and Enter act on the
   transcript. Esc returns to editing without stopping the agent, retrieving
   queued input or sending the draft.
3. **While writing:** Preserve Pi's editing, commands, external editor and
   configured keys. Shortcuts below describe the reference setup.

### Long pastes

Collapse a paste if it exceeds **10 lines** or **1,000 characters**. Show its
size. Only the next action matters, not how much time passes.

```text
Paste A, then B    [paste #1 +42 lines] [paste #2 +18 lines]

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
| `Alt+V`                                | Accept clipboard pixels or copied files.                    |
| Paste or drop of local paths only      | Attach supported images in order. Keep other paths as text. |
| Typed path, URL, prose, log or command | Keep the input literal.                                     |
| Typed or pasted `[Image 1]`            | Keep the label literal. It attaches nothing.                |

Accept batches and paths with spaces. After automatic conversion, **one Undo**
restores the exact text of the entire paste, including paths that became images.

### Edit and preview

Capture the pixels **when attached**. Show each image as one inline `[Image N]`
chip. Distinguish it from ordinary text without relying on color alone.

| Action                   | Result                                     |
| ------------------------ | ------------------------------------------ |
| Move across a chip       | Treat it as one unit.                      |
| Click anywhere on a chip | Place the cursor on it.                    |
| Cursor on a chip         | Show one bounded preview above the editor. |
| Cursor leaves            | Hide the preview.                          |
| Backspace or Delete      | Remove the whole chip.                     |
| Undo deletion            | Restore the same image.                    |

Show the image dimensions and, when available, the filename. Keep this
information visible in the preview even without terminal graphics.

### Image numbers and identity

**Image numbers are local to each message.** Keep each chip linked to its
captured pixels through reflow, external editing and recall. When combining
drafts, renumber images in reading order.

```text
Current draft    Before [Image 1]   ← original screenshot
Append           After  [Image 1]   ← revised screenshot
                 ───────────────────────────────────────
Result           Before [Image 1]

                 After  [Image 2]
```

### Missing images

If the message should contain an image but Composer can't recover it reliably:

- Show `[missing image 1]` in place, legibly even on narrow screens.
- Keep the rest editable. Block sending until the user removes or replaces it.
- Never guess from a number, matching prose or today's file at an old path.

## Send · What reaches Pi and what appears in the conversation

### Send both pixels and a path

Send each image **once, in reading order**. Use the same number for its inline
reference and its entry in the list of paths.

```text
[Image 1] ──┬── Image block ──▶ Pixels for a vision model
            └── Local path ───▶ File for an agent on the same filesystem
```

An agent may have the path but no access to the parent conversation.

- **Matching original file:** Reuse its path only if it still contains the
  attached image.
- **Changed, missing or no original file:** Write the captured pixels to a
  private temporary file on submission. Let the OS clean it up. Recall must
  still work after the file disappears.

Generate the numbered list of paths once per submission. Never add it to the
editable draft.

**If preparation fails**, explain why and keep the draft. **If Pi later omits an
image**, report the omission.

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

| Action                  | Result                                               |
| ----------------------- | ---------------------------------------------------- |
| `Alt+↑`                 | Retrieve queued input while work continues.          |
| `Esc` during generation | Stop work and retrieve queued input.                 |
| `↑` / `↓`               | Keep Pi's cursor movement and session history.       |
| `Ctrl+↑` / `Ctrl+↓`     | Cycle older and newer project messages.              |
| `Alt+H`                 | Search Project or All without changing the draft.    |
| `/tree`                 | Navigate with Pi and edit the selected user message. |

### Restore the editable message

Keep the user's words, including paths they wrote, and restore the attached
images. Remove only identifiable generated path lists and Pi's image processing
notes. Never use a preview or a matching caption as proof of image identity.

- **Queue:** Retrieve only undelivered messages. Keep Pi's steering and
  follow-up behavior. Stopping the agent does not bring back a sent turn.
- **Session and project history:** Editing a result ends cycling. Moving past
  the newest entry restores the original draft, including the cursor, collapsed
  pastes and images.
- **`/tree`:** Pi returns the selected message to an empty editor. Leave an
  existing draft untouched. Let Pi handle navigation. Never rewind
  automatically.

## Search and reuse · Project and global recall

### `Alt+H` · Find a message

- **Project** (default): Search the same Git checkout, including subfolders but
  excluding other worktrees. Outside Git, use the exact working directory.
- **All:** Search across projects.

Type to search. Show newest first, with age, project and image count where
useful. Let the reader inspect full text and images before choosing, even when
the list and preview can't fit side by side.

### Load, append, replace or copy

| Action                   | Effect on the draft                                               |
| ------------------------ | ----------------------------------------------------------------- |
| `Enter` · empty draft    | Load the message.                                                 |
| `Enter` · existing draft | Append a new paragraph at the end, regardless of cursor position. |
| Replace                  | Replace the whole draft.                                          |
| Copy                     | Copy message text. Leave the draft untouched.                     |
| Cancel                   | Return to the same content and cursor.                            |

**Nothing submits.** One Undo reverses a load, append or replacement.

### History source and search results

Use **Pi's saved sessions** as the only durable history. Include messages from
before Composer was installed and from earlier branches.

- **User messages:** Search what people wrote. Exclude identifiable subagent
  instructions, tool output and generated scaffolding.
- **Skills and templates:** Prefer the original invocation. If only expanded
  text survives, show it without inventing the original.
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
Steering    Check [Image 1] (A)    Check [Image 1] (A)
Follow-up   Check [Image 1] (B)    Check [Image 2] (B)
Draft       Also  [Image 1] (C)    Also  [Image 3] (C)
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

### 3. Retrieve identical captions with different screenshots

- **Try:** Queue one steering message and one follow-up. Start a third draft
  with its own image. Retrieve with `Alt+↑`, then try `Esc` in a fresh run. Edit
  and resubmit.
- **Check:** Only `Esc` stops generation. Each image block and path matches the
  right screenshot in the combined message. No extra turns appear. Presentable
  shows one set of thumbnails per request, live and reopened.

### 4. Reopen after files change

- **Try:** Change a source file and remove a clipboard temp file. Reopen and
  recall through history and `/tree`. Include a pre-Composer message.
- **Check:** Resubmission uses the pixels Pi saved and readable paths, even
  though the original files changed or disappeared.
- **Compare:** If the saved image itself is missing, the editor shows a missing
  chip and blocks sending.

### 5. Reuse a message with a draft in progress

- **Search:** From a subfolder, Project includes the rest of the checkout but
  excludes sibling worktrees. All includes both.
- **Preview, copy and cancel:** The draft and cursor stay unchanged.
- **Append:** Combine two messages that each have an `[Image 1]`. Both images
  remain distinct. The new paragraph goes at the end, not at the cursor.
- **Undo, replace and undo again:** Each Undo restores the original text,
  cursor, collapsed pastes and images. Nothing submits.

### 6. Switch between writing and reading

- **Try:** Send a multiline paste followed by Enter as Rex does. With a mixed
  draft, try a native question and external edit. In Presentable, inspect a sent
  image, expand it with Enter and return to editing.
- **Check:** The paste and Enter produce one submission. Inspection neither
  submits nor retrieves input. The draft and cursor stay intact. Copy hints and
  `↓ Latest` fit on the plain bottom rule without adding a row.
