# Pi Composer

**Pi Composer replaces Pi's input editor to make it easier to write, revise and
reuse messages.**

**Development preview.**

**Compatibility:** Tested with Pi 1.10.0 and 1.11.0. Other versions may work,
but some features depend on Pi internals that can change between releases.

## Features

### Writing and editing

- Keep large pastes compact. Paste the same text again to expand it in place.
- Stash a draft for this session and restore it with a click.
- Undo and redo edits, including clearing a draft.
- Edit the full text in your external editor without losing attachments.
- Keep Pi's theme, familiar shortcuts and autocomplete.

### Mouse selection and navigation

In fullscreen Pi:

- Click to place the cursor. Clicking a different row near an edge reveals more
  lines. Clicking the current row keeps the view steady.
- Double-click to select a word or triple-click to select a whole line.
- Drag and hold at the top or bottom of the draft or History preview to keep
  selecting as it scrolls.
- Copy text with its original indentation, spacing and line breaks, without
  added padding, borders or line breaks from screen wrapping.
- Copy collapsed pastes as full text and images as temporary local paths.

### Image attachments

- Paste screenshots, drop files or paste a list of image paths to attach them.
- Keep paths in prose as text. Open **Review attachments** to preview and choose
  images from the whole draft, including collapsed pastes.
- Return from an external editor to the same checklist for new image paths.
  Existing attachments return automatically.
- Preview an image by clicking its inline label or moving the cursor onto it.
- Copy text and images together from History or a selection in fullscreen Pi.
  Composer makes temporary copies so you can paste into another local session.
- Send pixels and local paths with messages, skills and prompt templates that
  use one `$@` or `$ARGUMENTS` slot without invoking another prompt. Repeated
  references share one image block.
- Use images with any other slash command. Composer replaces each chip in place
  with a path to a private temporary copy. The command decides how to use it.
- See which images are missing and fix them before sending.

### Message history and recall

- Recall messages and commands from this session.
- Cycle through prompts from the same directory across sessions.
- Search your project or all projects, including earlier branches.
- See repeated prompts once per directory. Different screenshots with the same
  caption stay separate.
- Recall skills and templates sent with Composer, including quotes and spacing.
- Preview matches and attachments without disturbing your draft.
- Load, append, replace or copy a message without sending it.

### Message recovery

- Recover recent failed submissions, including their images.
- Retrieve queued messages with their attachments, whether you interrupt the
  agent or let it continue.
- Keep attachments when you revisit a message or fork a session. If Pi saved
  only a path, it stays text.
- Recover saved images even if the original files changed or disappeared.

### Other extensions

- Avoid running Composer with other extensions that replace Pi's editor or
  handle image attachments. They can conflict.
- Try [Pi Presentable](https://github.com/reemus-dev/pi-presentable) to make
  Pi's conversations easier to read and navigate.

## Shortcuts and commands

| Action                            | Top-right button | Default shortcut | Slash command       |
| --------------------------------- | ---------------- | ---------------- | ------------------- |
| Undo                              | `↩`              | Pi’s Undo        | —                   |
| Redo                              | `↪`              | `Alt+R`          | —                   |
| Stash or restore a draft          | `▽` / `△`        | —                | —                   |
| Review attachments                | `◫`              | —                | —                   |
| Prompt history                    | `◔`              | —                | `/composer-history` |
| Cycle prompts from this directory | —                | `Alt+Shift+↑/↓`  | —                   |

History is available even in an empty draft. The review button appears when the
draft contains what looks like an image path.

### Icon style

Run `/composer-settings` to compare Unicode and Nerd Font icons in your
terminal. Press `←` or `→` to switch styles. Changes apply immediately. Use
`Tab` to switch between Global and Project. Press `R` to reset the global choice
or inherit it in this project.

Composer uses the first matching setting:

1. `PI_COMPOSER_ICONS_STYLE` (`unicode` or `nerd`)
2. `"icons.style"` in `.pi/pi-composer.json`
3. `"icons.style"` in `~/.pi/agent/pi-composer.json`
4. Nerd Font if `PI_NERD_FONTS=1`, otherwise Unicode

### Customize shortcuts

Add the bindings you want to `~/.pi/agent/keybindings.json`, then run `/reload`.
Pi and other extensions take priority. Use `[]` to disable a shortcut.

Composer honors Pi's `tui.editor.undo` bindings. Set `composer.undo` to add
another Undo shortcut just for Composer.

This example uses `Ctrl+↑/↓` for directory history and keeps `Ctrl+Shift+↑/↓`
for scrolling between prompts in fullscreen Pi:

```json
{
  "composer.undo": "alt+u",
  "composer.redo": "ctrl+shift+z",
  "composer.stash": "alt+s",
  "composer.review": "alt+j",
  "composer.history": "alt+h",
  "composer.previousPrompt": "ctrl+up",
  "composer.nextPrompt": "ctrl+down",
  "tui.altScreen.previousPrompt": "ctrl+shift+up",
  "tui.altScreen.nextPrompt": "ctrl+shift+down"
}
```

For clipboard images and copied files, Composer uses Pi's
`app.clipboard.pasteImage` binding (`Ctrl+V` by default on macOS).

### History and attachment review

| Shortcut        | History                        | Review attachments                           |
| --------------- | ------------------------------ | -------------------------------------------- |
| `↑` / `↓`       | Browse matches                 | Browse images and bulk actions               |
| `Home` / `End`  | —                              | Jump to the top or bottom                    |
| `Space`         | —                              | Toggle an image or select/deselect all       |
| `Enter`         | Load or append the message     | Attach checked images without sending        |
| `Esc`           | Close History                  | Press twice to keep all listed paths as text |
| `Tab`           | Switch between Project and All | —                                            |
| `PgUp` / `PgDn` | Scroll the preview             | —                                            |
| `Ctrl+R`        | Replace the draft              | —                                            |
| `Ctrl+X`        | Copy the selection or message  | —                                            |
