![Pi Composer editing a prompt with two dashboard screenshots, an image preview and a collapsed 42-line paste](https://raw.githubusercontent.com/reemus-dev/pi-composer/main/assets/composer.png)

# Pi Composer

**A better way to write, edit and reuse prompts in [Pi](https://pi.dev).**

Composer replaces Pi’s input editor while keeping its familiar shortcuts,
autocomplete and theme.

- **Write and revise.** Undo and redo edits, keep long pastes compact or open
  the full draft in your favorite editor.
- **Work with images.** Paste screenshots, preview attachments and copy text and
  images together.
- **Set a draft aside.** Stash a half-written prompt, ask a quick question and
  pick up where you left off.
- **Search your history.** Reuse prompts across sessions and projects,
  screenshots included.
- **Recover messages.** Bring back a cleared draft, a failed submission or a
  queued message.
- **Use your mouse.** Click to edit, double-click a word, triple-click a line or
  drag to copy.

Try it for one session:

```sh
pi -e npm:pi-composer
```

## Install

```sh
pi install npm:pi-composer
```

Tested with Pi 1.10.0 and 1.11.0. Changes to Pi’s internals may require a
Composer update. Other editor or image attachment extensions can conflict with
Composer.

To uninstall, run `pi remove npm:pi-composer`.

## Shortcuts and commands

Buttons appear above your draft when you can use them. Click them in fullscreen
mode (Pi’s default) or use the keyboard.

| Button    | Action                   | Default shortcut or command               |
| --------- | ------------------------ | ----------------------------------------- |
| `↩`       | Undo                     | `Ctrl+-`                                  |
| `↪`       | Redo                     | `Alt+R`                                   |
| `▽` / `△` | Stash or restore a draft | [Assign a shortcut](#customize-shortcuts) |
| `◫`       | Review attachments       | [Assign a shortcut](#customize-shortcuts) |
| `◔`       | Search history           | `/composer-history`                       |

Undo is `Ctrl+Z` on Windows and `Alt+Z` on WSL. The table shows the default
Unicode icons. The screenshot uses [Nerd Font icons](#icon-style).

### Reuse a prompt

Open **History** and type to search across sessions and branches. **Project**
searches the current Git checkout, or just the current directory outside Git.
Press `Tab` to search **All** projects.

| In History                                           | Press           |
| ---------------------------------------------------- | --------------- |
| Load a prompt or append it to your draft             | `Enter`         |
| Replace your draft                                   | `Ctrl+R`        |
| Copy the selection or whole prompt, including images | `Ctrl+X`        |
| Scroll the preview                                   | `PgUp` / `PgDn` |
| Return to your draft and cursor unchanged            | `Esc`           |

History never sends a message. One Undo restores your previous draft.

### Attach images

- **Paste a screenshot** with `Ctrl+V` or, on Windows and WSL, `Alt+V`. You can
  also drop files or paste image paths. Batches over six distinct image paths or
  50 MiB stay as text for review.
- **Preview an image** by clicking its label or moving the cursor onto it.
  Terminals without graphics show a caption.
- **Choose what to attach.** Paths in prose stay text. When Composer detects a
  possible image path, **Review attachments** appears. It scans collapsed pastes
  too. All matches start checked. `Space` toggles a file, `Enter` attaches
  without sending and `Esc` twice keeps the paths as text.
- **Copy text and images.** Drag across the draft or History preview. Press
  `Ctrl+X` if copy-on-select is off. Copying expands collapsed pastes and
  preserves line breaks. Paste into another local Composer session to restore
  the images.

**Composer sends [local file paths](#what-composer-sends-and-saves) to Pi
alongside attached images.** Those paths are part of the model’s context even
when hidden in the conversation.

### Edit a draft

- **Stash** keeps your draft and images in memory across `/reload`. **Restore**
  appends to a nonempty draft. Restore before quitting Pi or switching sessions.
- **Long pastes** collapse above 10 lines or 1,000 characters. Paste the same
  text again as your next action to expand it in place. Pi gets the full text.
- **Scroll a long draft** in fullscreen Pi without moving the cursor. Keep
  scrolling past either end to scroll the conversation.
- **Edit externally** with `Ctrl+G`. Images appear as Markdown links. Return to
  Pi to review new image paths without sending.
- **Undo** restores a draft cleared with `Ctrl+C`, reverses an external edit or
  turns automatically attached images back into the paths you pasted.

### Recover a message

| In the editor                                        | Press                                |
| ---------------------------------------------------- | ------------------------------------ |
| Recall prompts on this branch or recent failed sends | `↑` at the start of the draft        |
| Browse this directory’s prompts across sessions      | `Alt+Shift+↑/↓`                      |
| Retrieve queued messages while Pi works              | `Alt+↑` (`Alt+Q` on Windows and WSL) |
| Interrupt Pi and retrieve queued messages            | `Esc` during generation              |

- **Return to your draft:** Press `↓` past the newest prompt. In directory
  history, `Alt+Shift+↓` also works.
- **Before resending:** Check the conversation. Pi may already be working on a
  message you retrieved.

History, `/tree` and `/fork` restore images Pi saved, even if the originals are
gone. A path alone stays text. If you see `[missing image 1]`, remove or replace
that image before sending.

## What Composer sends and saves

- **Prompts and skills** include each distinct image once, plus local paths.
  Templates work the same way if they use a single `$@` or `$ARGUMENTS` slot and
  don’t invoke another prompt.
- **Other slash commands and the clipboard** receive paths to private temporary
  copies instead of image data.
- **Temporary copies.** When an image needs a path, Composer writes a private
  copy to the system temp directory. This includes pasted screenshots and images
  whose originals changed or disappeared. Copies can outlive the session.
  Composer leaves cleanup to the OS.
- **History** searches Pi’s local sessions, even those from before you installed
  Composer. It checks session headers across projects to find your checkout.
  Composer saves skill and template commands in those sessions for recall, not
  in a separate log.

## Customize shortcuts

Add bindings to `~/.pi/agent/keybindings.json`, then run `/reload`. Pi and other
extensions take priority.

<details>
<summary>Example bindings for all Composer actions</summary>

```json
{
  "composer.history": "alt+h",
  "composer.review": "alt+j",
  "composer.stash": "alt+s",
  "composer.undo": "alt+u",
  "composer.redo": "ctrl+shift+z",
  "composer.previousPrompt": "alt+shift+up",
  "composer.nextPrompt": "alt+shift+down"
}
```

`composer.undo` adds a shortcut alongside Pi’s `tui.editor.undo`. Use `[]` to
disable a Composer shortcut.

</details>

## Icon style

Run `/composer-settings` to compare Unicode and Nerd Font icons. Press `Tab` to
switch between Global and Project.

<details>
<summary>Icon settings in order of precedence</summary>

1. `PI_COMPOSER_ICONS_STYLE` (`unicode` or `nerd`)
2. Project: `.pi/pi-composer.json`
3. Global: `~/.pi/agent/pi-composer.json`
4. Nerd Font if `PI_NERD_FONTS=1`, otherwise Unicode

Both files use a single top-level key: `{"icons.style": "nerd"}`.

</details>

## Related

For easier reading and navigation in Pi conversations, try
[Pi Presentable](https://github.com/reemus-dev/pi-presentable).
