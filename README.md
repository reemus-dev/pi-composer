![Pi Composer editing a prompt with two dashboard screenshots, an image preview and a collapsed 42-line paste](./assets/composer.png)

# Pi Composer

**A better way to write, edit and reuse prompts in [Pi](https://pi.dev).**

Composer replaces Pi’s input editor while keeping its familiar shortcuts,
autocomplete and theme.

- **[Attach screenshots](#attach-images).** Pi’s built-in editor pastes a file
  path. Composer lets you preview the screenshot and sends both the image and
  its local path with your prompt.
- **[Stash a draft](#edit-a-draft).** Set a half-written prompt aside, ask a
  quick question and restore the draft with its images.
- **[Search your history](#reuse-a-prompt).** Reuse prompts across sessions and
  projects, screenshots included.
- **[Recover a message](#recover-a-message).** Bring back a cleared draft, a
  failed submission or a queued message with its attachments.
- **[Copy text and images](#attach-images).** Drag to copy a selection with long
  pastes expanded and line breaks intact.
- **[Revise a prompt](#edit-a-draft).** Redo an edit, expand a collapsed paste
  in place or edit a draft with images in your favorite editor.

## Install

Requires Node.js 22.19.0 or later. Tested with Pi 1.10.0 and 1.11.0. Changes to
Pi’s internals may require a Composer update. Other editor or image attachment
extensions can conflict with Composer.

Try it for one session without adding Composer to your Pi settings:

```sh
pi -e npm:pi-composer
```

Look for **History** (`◔` by default) at the top right of the editor. In
fullscreen Pi, type a few words, click **Stash** and then **Restore** to bring
them back.

To use Composer in future sessions:

```sh
pi install npm:pi-composer
```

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

- **macOS:** Use Option for `Alt`. If `Option+R` types `®`, configure your
  terminal to send Alt or Meta, or [rebind Redo](#customize-shortcuts).
- **Windows and WSL:** Undo is `Ctrl+Z` on Windows and `Alt+Z` on WSL.
- **Icons:** The table shows the default Unicode icons. The screenshot uses
  [Nerd Font icons](#icon-style).

### Reuse a prompt

Run `/composer-history` in an empty editor. If you’re already writing, click
**History** or use a [custom shortcut](#customize-shortcuts) to keep your draft.

Type to search your prompts across sessions and branches. **Project** covers the
current Git checkout, or just the current directory outside Git. Press `Tab` to
search **All** projects. Use `↑` and `↓` to preview a result.

| In History                                           | Press           |
| ---------------------------------------------------- | --------------- |
| Load into an empty editor or append a new paragraph  | `Enter`         |
| Replace your draft                                   | `Ctrl+R`        |
| Copy the selection or whole prompt, including images | `Ctrl+X`        |
| Scroll the preview                                   | `PgUp` / `PgDn` |
| Return to your draft and cursor unchanged            | `Esc`           |

History never sends a message. One Undo restores your previous draft.

### Attach images

Paste a screenshot with `Ctrl+V` or, on Windows and WSL, `Alt+V`. For local
files, Composer recognizes PNG, JPEG, WebP, GIF and BMP.

| What you do                               | What happens                            |
| ----------------------------------------- | --------------------------------------- |
| Drop images or paste just their paths     | Composer attaches them automatically    |
| Exceed six distinct image paths or 50 MiB | The whole batch stays text for review   |
| Type a path or paste it in a sentence     | The path stays text until you attach it |

- **Preview an image** by clicking its label or moving the cursor onto it. If
  your terminal shows only a caption, the image is still attached.
- **Choose what to attach.** When **Review attachments** appears, click it to
  scan the draft, including collapsed pastes. All matches start checked. Press
  `Space` to toggle a file, then `Enter` to attach up to 50 MiB without sending.
  Press `Esc` twice to keep all paths as text.
- **Copy text and images.** Drag across the draft or History preview. Press
  `Ctrl+X` if copy-on-select is off. Copying expands collapsed pastes and
  preserves line breaks. Paste into another local Composer session to restore
  the images.

**Composer sends [local file paths](#what-composer-sends-and-saves) to Pi
alongside attached images.** Those paths are part of the model’s context even
when hidden in the conversation.

### Edit a draft

- **Stash** keeps your draft and images in memory across `/reload`. Quitting Pi
  or switching sessions discards the stash. **Restore** appends the stashed
  draft if you’ve already started another one.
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

- **Return to your draft:** Before editing a recalled prompt, press `↓` past the
  newest one. In directory history, `Alt+Shift+↓` also works.
- **After queue retrieval:** Pi combines steering messages, follow-ups and your
  draft in that order. Undo won’t put messages back in the queue.
- **Before resending:** Check the conversation. Pi may already be working on a
  message you retrieved.

History, `/tree` and `/fork` restore images Pi saved, even if the originals are
gone. A path alone stays text. If you see `[missing image 1]`, remove or replace
that image before sending.

## What Composer sends and saves

| Destination                            | What Composer provides                     |
| -------------------------------------- | ------------------------------------------ |
| Prompts, skills and simple templates   | Each distinct image once, plus local paths |
| Other slash commands and the clipboard | Paths to private copies, not image data    |

- **Shell commands** (`!`) can’t include images. Composer blocks the command and
  keeps your draft.
- **Simple templates** use a single `$@` or `$ARGUMENTS` slot and don’t invoke
  another prompt.
- **Local paths.** For prompts, Composer uses the original file if it still
  matches the attachment. Otherwise it makes a private copy, as it does for
  pasted screenshots.
- **Private copies** live under `pi-composer/images/` in your system temp
  directory. On Unix with a shared temp directory, Composer uses
  `/tmp/pi-composer-<uid>/images/`. Copies can outlive the session. Composer
  leaves cleanup to the OS. Deleting a copy breaks links to it.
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
