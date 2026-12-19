# Pi Composer

**Pi Composer replaces Pi's input editor to make it easier to write, revise and
reuse messages.**

**Development preview.** Rex Composer integration is still planned.

## Features

### Writing and editing

- Keep large pastes compact. Paste the same text again to expand it in place.
- Click near the edge of a long draft to reveal the lines beyond it.
- Set a draft aside, ask a side question and restore the draft with a click.
- Click Undo to reverse an edit or recover a draft cleared with `Ctrl+C`.
- Edit the full text in your external editor without losing attachments.
- Keep Pi's theme, familiar shortcuts and autocomplete.

### Image attachments

- Paste screenshots, drop files or paste a list of image paths.
- Choose which paths in pasted text or external edits become attachments.
- Preview an image by clicking its inline label or moving the cursor onto it.
- Copy text and images together from History or a selection in fullscreen Pi.
  Composer makes temporary copies so you can paste into another local session.
- Refer to an image several times. Send it and its local path only once.
- See which images are missing and fix them before sending.

### Message history and recall

- Browse the current session or cycle through prompts from the same working
  directory across sessions.
- Search your project or all projects with `Alt+H`, including earlier branches.
- See repeated prompts once per directory. Different screenshots with the same
  caption stay separate.
- Recall saved skill and template commands with their original arguments, quotes
  and spacing.
- Preview matches and attachments without disturbing your draft.
- Load, append, replace or copy a message without sending it.

### Message recovery

- Retrieve queued messages with their images, whether you interrupt the agent or
  let it continue.
- Keep attachments when you return to a message with `/tree` or `/fork`.
- Recover saved images even if the original files changed or disappeared.

### Integration

- Use Composer on its own or with Pi Presentable.
- Replace `pi-paster` and the message history features of `prompt-recall`.
