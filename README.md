# Pi Composer

**Pi Composer is a replacement for Pi's built-in input editor, designed to make
writing, editing and reusing messages easier.**

**Development preview.** Rex Composer compatibility is still planned.

## Writing and editing

- A cleaner, more polished editor that adapts to your terminal theme.
- Automatically collapse large pastes to keep drafts readable.
- Paste the same content again to expand it for editing.
- Set a draft aside, ask a side question and restore it with a click.
- Undo changes to text, pasted content and attachments.
- Recover a draft accidentally cleared with `Ctrl+C`.
- Preserve Pi's familiar keyboard shortcuts, autocomplete and external editor
  support.

## Image attachments

- Attach images from the clipboard, pasted file paths or drag and drop.
- Display attachments inline as compact, editable chips.
- Preview images by clicking or moving the cursor onto them.
- Copy text and images together from History or a selection in fullscreen Pi.
  Paste as usual, even in another local Composer session. Composer creates
  temporary files for copied images, so you don't need to save screenshots
  first.
- Send both the image and a usable file path to the agent.
- Warn about missing attachments and prevent incomplete messages from being
  sent.

## Message history and recall

- Browse previous messages from the current session or project.
- Search past messages across all projects.
- Recall messages from existing Pi sessions, including earlier branches.
- Preview past messages at the search match and inspect their attachments.
- Load, append, replace or copy previous messages.
- Browse history without losing your current draft.

## Message recovery

- Keep image attachments when retrieving queued messages for editing, whether
  you let the agent continue or interrupt it.
- Recall previously sent images even if their original files have changed or
  disappeared.

## Integration

- Work independently of other Pi extensions.
- Integrate with Pi Presentable.
- Replace `pi-paster` and the message history features of `prompt-recall`.
