![Pi Composer editing a prompt with two dashboard screenshots, an image preview and a collapsed 42-line paste](./assets/composer.png)

# Pi Composer

**Write, edit and reuse [Pi](https://pi.dev) prompts, screenshots included.**

Pull last week’s dashboard screenshot from a previous session. Paste today’s
version beside it. Add 42 lines of customer feedback without losing sight of the
question you’re writing.

Composer is a Pi extension that replaces the input editor while keeping your
shortcuts, autocomplete and theme.

[Install](#install) · [Features](#features) · [Images](#attach-images) ·
[History](#search-history) · [Recovery](#recover-a-message) ·
[Shortcuts](#shortcuts-and-commands) · [Icon style](#icon-style) ·
[Privacy](#what-composer-sends-and-saves)

> [!TIP]
> Composer focuses on the prompt you’re writing. For the conversation above it,
> pair Composer with
> [Pi Presentable](https://github.com/reemus-dev/pi-presentable). Fold tool
> calls, inspect diffs and jump between replies.

## Install

**Requirements**

- **Pi:** Tested with 1.10.0 and 1.11.0. Changes to Pi’s internals can break
  Composer. Other editor or image attachment extensions can conflict with it.
- **Node.js:** 22.19.0 or later.
- **Terminal:** Mouse controls require fullscreen Pi (the default). Without
  inline graphics, you still get image captions and can send attachments.

**Privacy:** When you send an image with a prompt, the model also gets its
[local file path](#what-composer-sends-and-saves).

Install with:

```sh
pi install npm:pi-composer
```

Try without installing:

```sh
pi -e npm:pi-composer
```

## Features

- **Edit long prompts with the mouse.**
  - Click anywhere in your draft to place the cursor.
  - Use the wheel to scroll your draft without moving the cursor.
  - Keep scrolling at either end to scroll the conversation.
  - Double-click to select a word or triple-click to select a whole line.
  - Drag to the top or bottom edge to select beyond what’s on screen.

- **See the screenshots you’re writing about.**
  - Paste a screenshot or drop several images into a prompt.
  - Preview each image without moving the line you’re editing.
  - Refer to the same image several times and send it once.
  - Send the version you attached, even if the file has changed.
  - [Choose which images to attach](#review-attachments) from a pasted log.

- **Ask a quick question without losing your draft.**
  - Click **Stash** (`▽`) to set a half-written prompt aside.
  - **Restore** (`△`) brings back your text, images and cursor position.
  - If you’ve started another draft, Restore appends the stash below it.
  - Undo the append to get both drafts back.
  - The stash survives `/reload` but clears when you switch sessions or quit.

- **Reuse prompts across sessions and projects.**
  - [Search your history](#search-history) without disturbing your draft.
  - Find prompts from before you installed Composer.
  - Reuse a paragraph, a single screenshot or the whole prompt.
  - Recall a skill or template command as you typed it, before expansion.

- **Copy text and images together.**
  - Drag across your draft or a History preview without moving the cursor.
  - Keep indentation and real line breaks, even when text wraps.
  - Copy the full text behind a collapsed paste.
  - [Paste into another local session](#copy-and-paste) with images in place.

- **Keep long pastes out of the way.**
  - Text over 10 lines or 1,000 characters collapses to one label.
  - With [images copied from Composer](#copy-and-paste), the line limit rises
    to 20. The label includes the image count: `[≡ +42 lines · 3 images]`.
  - Paste again as your next action to expand it in place.
  - Pi gets the same text and images either way.

- **Work in your own editor.**
  - Press `Ctrl+G` to open the draft with long pastes expanded.
  - Move, duplicate or remove images by editing their Markdown links.
  - Review new image paths when you return to Pi, without sending.
  - Undo the entire edit in one step.

- **[Recover a message](#recover-a-message) with its attachments.**
  - Undo an accidental `Ctrl+C` to restore a cleared draft.
  - Bring back a recent failed send even after sending another prompt.
  - Take queued messages back for editing while Pi keeps working.

## Attach images

Paste a screenshot with `Ctrl+V` (`Alt+V` also works on Windows and WSL).
Composer shows a numbered label like `[▧ 1]` in place of a file path. Click the
label or move onto it with the arrow keys to preview the image. `Backspace` or
`Delete` removes that reference.

### Local files

Drop images or paste just their paths to attach them automatically. One Undo
restores the paths. Composer recognizes PNG, JPEG, WebP, GIF and BMP.

- **Batch limits:** Up to six distinct image paths and 50 MiB total. Larger
  batches stay as text for review.
- **macOS:** You can also copy files in Finder and press `Ctrl+V` in Pi.
- **Windows:** Paste relative paths like `shots/before.png`. Drive-letter paths
  stay as text.

### Review attachments

Paths you type or paste in a sentence stay as text. Click **Review attachments**
(`◫`) or use a [custom shortcut](#customize-shortcuts) to find local images
throughout the draft, including inside collapsed pastes.

1. Preview files with `↑` and `↓`. All matches start checked.
2. Press `Space` or click a path to toggle it everywhere it appears.
3. Press `Enter` to attach the checked files (up to 50 MiB total) without
   sending. Press `Esc` twice to keep all paths as text.

### Copy and paste

In fullscreen Pi, drag across your draft or a History preview. To copy just one
image, drag across its label. For a longer selection, hold the pointer at the
top or bottom edge to scroll.

If copy-on-select is off, press `Ctrl+X` or `Ctrl+C`. With a selection, `Ctrl+C`
copies instead of clearing your draft.

Use your terminal’s paste shortcut in any Composer session on the same machine.
Composer restores the images even in the middle of a sentence. Other apps get
text with paths to temporary copies of the images.

## Search history

Click **History** (`◔`) or use a [custom shortcut](#customize-shortcuts) while
writing. From an empty editor, you can also run `/composer-history`.

Type to search your prompts across sessions and branches. **Project** covers the
current Git checkout, including subdirectories but excluding other worktrees.
Outside Git, it covers just the current directory.

| In History      | Action                                                                    |
| --------------- | ------------------------------------------------------------------------- |
| `Tab`           | Search **All** projects or return to **Project** with the same query      |
| `↑` / `↓`       | Preview a prompt and its images                                           |
| `PgUp` / `PgDn` | Scroll the preview                                                        |
| `Enter`         | Load the prompt or append it as a new paragraph to your draft             |
| `Ctrl+R`        | Replace your draft                                                        |
| `Ctrl+X`        | Copy the selection or whole prompt, including images, and stay in History |
| `Esc`           | Return to your draft and cursor unchanged                                 |

History restores the images Pi saved, even if you’ve overwritten the files.
Loading, appending and replacing never send the prompt. One Undo restores your
previous draft.

To reuse just one screenshot, [copy its label](#copy-and-paste) in the preview,
press `Esc` and paste it where you want it.

## Recover a message

| Action                                                 | Button or default shortcut            |
| ------------------------------------------------------ | ------------------------------------- |
| Restore a draft cleared with `Ctrl+C`                  | [Undo](#shortcuts-and-commands) once  |
| Recall a recent failed send or a prompt on this branch | `↑` at the start of the draft         |
| Browse this directory’s prompts across sessions        | `Alt+Shift+↑/↓` anywhere in the draft |
| Search this checkout or all projects                   | [History](#search-history) (`◔`)      |
| Retrieve queued messages while Pi keeps working        | `Alt+↑` (`Alt+Q` on Windows and WSL)  |
| Interrupt Pi and retrieve queued messages              | `Esc` while Pi is responding          |

**Browsing with the arrow keys?** Press `↓` past the newest prompt to return to
your original draft. In directory history, `Alt+Shift+↓` also works. Editing a
result ends browsing.

**Retrieving the queue empties it.** Pi combines steering messages, follow-ups
and your draft in that order. Undo only affects edits you make after retrieval.
It can’t requeue messages. Check the conversation before resending because Pi
may already be working on one of them.

**Missing an image?** History, `/tree` and `/fork` can restore images Pi saved,
even if the files are gone. A path alone stays text. If you see
`[missing image 1]`, you can’t send until you remove or replace it. Select the
label, press `Backspace` or `Delete` and reattach the image if needed.

## Shortcuts and commands

Buttons appear above your draft as actions become available. Click them in
fullscreen Pi or [assign shortcuts](#customize-shortcuts). The table uses
Unicode icons. The screenshot shows [Nerd Font icons](#icon-style).

| Action                     | Default shortcut or command                    |
| -------------------------- | ---------------------------------------------- |
| `↩` Undo                   | `Ctrl+-` (`Ctrl+Z` on Windows, `Alt+Z` on WSL) |
| `↪` Redo                   | `Alt+R`                                        |
| `▽` / `△` Stash or restore | No default                                     |
| `◫` Review attachments     | No default                                     |
| `◔` Search history         | `/composer-history` in an empty editor         |
| Change icon style          | `/composer-settings`                           |

On macOS, use Option for `Alt`. If `Option+R` types `®`, configure your terminal
to send Alt or Meta, or rebind Redo.

### Customize shortcuts

Add bindings to `~/.pi/agent/keybindings.json`, then run `/reload`. This example
assigns shortcuts to the three actions without default keys:

```json
{
  "composer.history": "alt+h",
  "composer.review": "alt+j",
  "composer.stash": "alt+s"
}
```

Use an array for multiple keys or `[]` to disable a Composer shortcut. Pi and
other extensions take priority if they already use a key.

<details>
<summary><strong>Show all Composer keybindings</strong> — defaults and Pi’s Undo key</summary>

| Binding                   | Default          |
| ------------------------- | ---------------- |
| `composer.history`        | None             |
| `composer.review`         | None             |
| `composer.stash`          | None             |
| `composer.undo`           | None             |
| `composer.redo`           | `alt+r`          |
| `composer.previousPrompt` | `alt+shift+up`   |
| `composer.nextPrompt`     | `alt+shift+down` |

`composer.undo` adds a shortcut alongside Pi’s `tui.editor.undo`. Setting
`composer.undo` to `[]` leaves Pi’s Undo key in place.

</details>

## Icon style

Run `/composer-settings` to switch between Unicode and Nerd Font icons globally
or for one project. Changes save immediately. Press `R` to reset the selected
scope.

Composer uses the first valid setting it finds:

1. `PI_COMPOSER_ICONS_STYLE` (`unicode` or `nerd`)
2. Project: `.pi/pi-composer.json`
3. Global: `~/.pi/agent/pi-composer.json`
4. Unicode by default

Both files use the same format: `{"icons.style": "nerd"}`.

> [!TIP]
> Set `PI_NERD_FONTS=1` to use Nerd Font icons by default. An explicit icon
> setting takes precedence.

## What Composer sends and saves

**The model sees local file paths** even when Pi hides the path list in the
conversation.

| Where you use an image                 | What Composer provides                                     |
| -------------------------------------- | ---------------------------------------------------------- |
| Prompts, skills and simple templates   | Each distinct image once, plus local paths                 |
| Other slash commands and the clipboard | Paths to temporary copies, not image data                  |
| Shell commands (`!`)                   | Nothing. Composer blocks the command and keeps your draft. |

Simple templates have just one argument slot (`$@` or `$ARGUMENTS`) and don’t
invoke another template or skill.

**Image files.** Composer captures each image when you attach it. For prompts,
it uses the original path if the file still matches. If the file changes or
disappears, or you paste a screenshot, Composer uses a private temporary copy.

Copies live in `pi-composer/images/` under your system temp directory, or in
`/tmp/pi-composer-<uid>/images/` on Unix with a shared temp directory. They can
outlive the session. Composer leaves cleanup to the OS. Deleting a copy breaks
links to it, but doesn’t remove images Pi saved in your sessions.

**History.** Composer searches Pi’s local sessions and keeps no separate history
log. It reads session headers across projects to find your checkout. It records
skill and template commands in those sessions so you can recall what you typed
instead of the expanded text.
