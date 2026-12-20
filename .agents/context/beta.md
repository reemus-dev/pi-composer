# Pi Composer · Personal beta checklist

Use synthetic sessions and Pi's offline sample replies. Pair these cases with
[the editor review cases](design.md#review-cases--what-to-try-and-what-to-check).
Paths below are relative to `src/` unless noted.

## 1. Prevent lost or misplaced attachments

- **Fork a message** (`index.ts`, `history.ts`, `editor.ts`). Capture the
  selected entry before Pi replaces the session. Restore it only for the
  corresponding fork and text write. Try identical captions with different
  images, an image-only message, a template and a cancelled fork. Resending must
  preserve the selected images without exposing the generated path list.
- **Retry after failed compaction** (`message.ts`, `editor.ts`). Fail a queue
  flush after Pi processes the input. Try both retrieval and retry. Recognize
  the original receipt and the transformed message. Never swallow the prompt,
  send the receipt or duplicate a delivery. If delivery is uncertain, restore
  for review. Include a batch that fails partway through.
- **Release abandoned submissions** (`message.ts`, `editor.ts`, `index.ts`).
  Change a draft during preparation, reject a send before a run starts and retry
  the same caption with different pixels. Keep the failed draft reachable
  without listing stale attempts as queued or matching them to new sends. Pi's
  idle and pending flags don't cover its separate compaction queue. Check
  rewrites before and after Composer's input hook without trying to reverse
  arbitrary changes. After two failed sends, verify `↑` reaches both drafts.
  Withdraw a queue and press Undo. The retrieved input must remain available.
- **Return from a dialog** (`editor.ts`, `transfer.ts`). Recall a prompt with
  tabs, CRLF and an image. Close a non-overlay `ui.custom` dialog. A text round
  trip must not flatten the draft, move the cursor or create an Undo step.
  Distinguish source text from terminal display substitutions.
- **Recall literal labels** (`message.ts`). Split a typed `[Image 1]` across
  text and a collapsed paste, then attach a real image. Count labels across the
  expanded text so the real chip stays in place. Preserve quoted omission notes
  and path lists as text. Still block sending when a real attachment is missing.
  Keep the safeguards for ambiguous queue matches and old `pi-paster` messages
  in Pi sessions.
- **Paste filenames** (`media.ts`, `editor.ts`). Keep nonexistent filenames in
  text pastes literally. Try Finder escapes, apostrophes, mixed batches and
  commands. Distinguish text from an explicit file transfer. On a failed
  attachment, keep the user's input recoverable and cancel any waiting Enter.

## 2. Make external editing reversible

Check Neovim now and reuse these cases for a future Rex external-editor mode:

- **Open and return** (`transfer.ts`, `editor.ts`). Expand pastes for editing. A
  no-op save, quit or failed launch preserves the exact draft, including a final
  newline, chip state, selection and cursor. See
  [Pi's text handoffs](pi.md#text-handoffs). A later unrelated text write must
  not consume a cancelled edit.
- **Edit around a paste.** Restore unchanged blocks when their boundaries are
  easy to identify. Prefer expanded text over guessing or a complex comparison.
  One Undo restores the original draft. Never overwrite a newer draft or send on
  return.
- **Move images.** Show usable paths. Moving, duplicating or deleting a known
  reference does the same to its attachment. Keep the captured pixels even if
  the source changes. Distinguish a reference from a literal copy of the same
  path. Flag unresolved references before sending.
- **Review images.** Try the
  [attachment checklist](design.md#review-image-paths) on external return and
  from a mixed paste. Check scrolling, bulk actions, Home/End and two
  consecutive Esc presses. Keep existing attachments intact. After `:wq`, try an
  immediate extra Enter with and without a review. Do not send or confirm.
  Reopen with the review button after editing. Try seven dropped files and a
  changed file between preview and confirmation.
- **Deduplicate images.** Paste A, B, A alongside a literal `[Image 1]`. Expect
  references 1, 2, 1 and two image blocks. Delete the first reference, undo,
  copy, retrieve from the queue and reopen. Verify all positions and pixels,
  including when two paths have identical contents.
- **Temporary images.** Copy the same screenshot across sessions. Check that the
  private snapshot is reused, that a changed file never substitutes new pixels
  and that recall works after the temporary file disappears.
- **Keep Rex's two actions distinct.** Editing a file should return a draft
  without sending. Rex's current generic Send pastes at Pi's cursor and presses
  Enter. Try it with an empty and a nonempty draft. A live handoff needs
  explicit conflict handling and confirmation from Pi, not a timing heuristic.

## 3. Make editing and recall predictable

- **Selection** (`selection.ts`, `picker.ts`). Drag across wrapped plain text
  and mixed drafts. Preserve typed newlines and indentation. Keep word and line
  selection usable. With copy-on-select off, clicking History Copy must copy the
  same selection as the keyboard shortcut, not the entire message.
- **Cycling** (`cycling.ts`, `editor.ts`). Switch from `↑` to `Alt+Shift+↑` and
  back past the newest prompt. Restore the original draft and cursor. With no
  history, `↑` must not trap the next `↓`. Clear stale alerts, hover and
  preferred column on recall. Check rapid input on a cold scan without
  discarding the keystrokes Composer already queues.
- **History preview** (`picker.ts`, `layout.ts`). Keep the same passage or image
  in view across a resize, delayed image load and updated search results. Keep
  visible captions when graphics clip. Align narrow scope buttons with their
  labels and highlight only the matching source text after a tab.
- **Editing controls** (`keys.ts`, `editing.ts`, `editor.ts`). Undo a backslash
  plus Enter in one step. Respect remapped submit, newline and picker actions
  where Pi provides them. Check that the Undo button and keyboard Undo stay
  available together, including after clearing a draft. Stash an image, run
  `/reload`, then restore it. `/new` starts with a separate stash.
- **Visual details** (`border.ts`, `layout.ts`, `preview.ts`). Reserve space for
  draft actions during long status messages. Show one caret before a chip with
  hardware cursors. Omit generated temporary filenames from captions.

## 4. Measure before optimizing

- **Search** (`history.ts`, `picker.ts`). Compare cold and repeated All searches
  on a large synthetic store. Reuse unchanged sessions across scopes without
  retaining image bytes or evicting other scopes on a narrower scan. Measure
  sorting and rendering per batch. Keep the selected result stable.
- **Long sessions** (`index.ts`, `media.ts`, `preview.ts`, `editing.ts`). Check
  same-session quotations of earlier image prompts, repeated screenshot copies,
  resize traffic and images held by Undo and yank. Pi already evicts offscreen
  Kitty images. Measure before adding another cache.
- **Input latency** (`editor.ts`, `layout.ts`). Compare expanded and collapsed
  long drafts. Check ordinary paste followed immediately by Enter through Pi's
  terminal input buffer before changing paste framing or serialization.

## 5. Try the daily workflow offline

Use real mouse input, the system clipboard and the configured external editor
with synthetic content. Repeat with and without Presentable, across narrow and
wide terminals and both themes. Check the default directory shortcuts, then try
[custom shortcuts](../../README.md#customize-shortcuts) after `/reload`. Open
History from `/composer-history` and from the button with a draft in progress.
Reopen saved sessions and verify that only one extension handles each action.
Keep the stash session-local and Pi sessions as the only durable history.
