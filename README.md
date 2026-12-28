![Pi Composer editing a prompt with two dashboard screenshots, an image preview and a collapsed 42-line paste](./assets/composer.png)

# Pi Composer

**Write, edit and reuse [Pi](https://pi.dev) prompts, screenshots included.**

Composer replaces Pi’s input editor and keeps its shortcuts, autocomplete and
theme.

- **[Attach images](#attach-images).** Preview a pasted screenshot instead of
  seeing just a file path. Copy text and images together.
- **[Edit a draft](#edit-a-draft).** Expand a long paste or stash your draft
  while you ask a quick question.
- **[Search history](#search-history).** Reuse a prompt and its images from
  another session or project.
- **[Recover a message](#recover-a-message).** Bring back a cleared draft, a
  failed send or a queued message.

## Install

- **Requirements:** Pi and Node.js 22.19.0 or later. Tested with Pi 1.10.0 and
  1.11.0.
- **Compatibility:** Changes to Pi’s internals can break Composer. Other
  extensions that replace the editor or handle images can conflict with it.
- **Privacy:** When you send a prompt with an image, the model also gets its
  [local file path](#what-composer-sends-and-saves).

Try Composer for one session without adding it to Pi’s settings:

```sh
pi -e npm:pi-composer
```

Copy a screenshot and press `Ctrl+V`, or paste the relative path to a local PNG.
When a numbered label appears, press `←` to preview the image without sending
it. Terminals without image support show just the caption.

To load Composer every time you start Pi, run:

```sh
pi install npm:pi-composer
```

To uninstall, run `pi remove npm:pi-composer`.

Buttons appear above your draft as actions become available. Click them in
fullscreen Pi (the default) or use
[shortcuts and commands](#shortcuts-and-commands).

## Attach images

Paste a screenshot with `Ctrl+V` (`Alt+V` also works on Windows and WSL). Pi’s
built-in editor inserts a file path. Composer attaches the image and shows a
label such as `[▧ 1]`.

Click the label or move onto it with the arrow keys to preview the image. If you
see only a caption, the image is still attached. Press `Backspace` or `Delete`
on the label to remove it.

### Attach local files

Composer recognizes PNG, JPEG, WebP, GIF and BMP. On Windows, paste relative
paths such as `shots/before.png`. Drive-letter paths stay as text.

| What you do                                                       | What happens                   |
| ----------------------------------------------------------------- | ------------------------------ |
| Drop files or paste just their paths                              | Composer attaches the images.  |
| Include more than six distinct image paths or exceed 50 MiB total | The whole batch stays as text. |
| Type a path or paste it in a sentence                             | The path stays as text.        |

On macOS, you can also copy image files in Finder and press `Ctrl+V` in Pi.
After Composer converts file paths to attachments, one
[Undo](#shortcuts-and-commands) restores the paths.

### Choose which files to attach

To attach images from paths that stayed as text, click **Review attachments**
(`◫`) or use a [custom shortcut](#customize-shortcuts). Composer checks the
whole draft, including collapsed pastes.

1. Use `↑` and `↓` to preview files. All matching paths start checked.
2. Press `Space` or click a path to toggle it everywhere it appears.
3. Press `Enter` to attach the checked files (up to 50 MiB total) without
   sending. Unchecked paths stay as text. Press `Esc` twice instead to keep all
   paths as text.

### Copy text and images together

In fullscreen Pi, drag across your draft or a History preview. If copy-on-select
is off, press `Ctrl+X` or `Ctrl+C`. With a selection, `Ctrl+C` copies instead of
clearing the draft.

Composer expands long pastes and puts a path to a temporary copy of each image
on the clipboard. Paste into another Composer session on the same machine to
restore the images, even inside a sentence. Other apps get the paths as text.

## Edit a draft

- **Stash a draft.** Click **Stash** (`▽`) or use a
  [custom shortcut](#customize-shortcuts) to set aside your text, images and
  cursor position. **Restore** (`△`) picks up where you left off or appends the
  stash below a new draft. One Undo brings back both the previous draft and the
  stash. The stash survives `/reload` but disappears when you switch sessions or
  quit Pi.
- **Expand a long paste.** Composer collapses pastes over 10 lines or 1,000
  characters. Paste the same text again as your next action to expand it in
  place without inserting a second copy. Pi gets the full text either way.
- **Use your own editor.** Press `Ctrl+G` to open Pi’s configured editor with
  long pastes expanded and images as Markdown links. Move a link to move the
  image, or delete it to remove the attachment. Return to Pi to review any new
  image paths without sending the draft. One Undo reverses the entire edit.
- **Select text in fullscreen Pi.** Click to place the cursor, double-click a
  word, triple-click a line or drag to select.
- **Scroll a long draft** (unreleased). In fullscreen Pi, the mouse wheel
  scrolls the draft under the pointer without moving the cursor. Keep scrolling
  at either end to scroll the conversation.

## Search history

Click **History** (`◔`) or use a [custom shortcut](#customize-shortcuts) to
search without losing your draft. From an empty editor, you can also run
`/composer-history`.

Type to filter your prompts across sessions and branches, including those from
before you installed Composer. **Project** searches the current Git checkout,
including subdirectories but excluding other worktrees. Outside Git, it searches
only the current directory. Press `Tab` to search **All** projects.

| In History      | Action                                                                       |
| --------------- | ---------------------------------------------------------------------------- |
| `↑` / `↓`       | Preview a prompt and its images                                              |
| `PgUp` / `PgDn` | Scroll the preview                                                           |
| `Enter`         | Load the prompt or append it as a new paragraph to your draft                |
| `Ctrl+R`        | Replace your draft                                                           |
| `Ctrl+X`        | Copy the selection or the whole prompt with its images and keep History open |
| `Esc`           | Return to your draft and cursor unchanged                                    |

Loading, appending or replacing brings the prompt and its saved images into the
editor without sending. One Undo restores your previous draft.

## Recover a message

| Action                                                   | Default shortcut                      |
| -------------------------------------------------------- | ------------------------------------- |
| Restore a draft cleared with `Ctrl+C`                    | [Undo](#shortcuts-and-commands) once  |
| Recall a recent failed send or a prompt from this branch | `↑` at the start of the draft         |
| Browse this directory’s prompts across sessions          | `Alt+Shift+↑/↓` anywhere in the draft |
| Retrieve the queue while Pi keeps working                | `Alt+↑` (`Alt+Q` on Windows and WSL)  |
| Interrupt Pi and retrieve the queue                      | `Esc` while Pi is responding          |

**While browsing**, press `↓` past the newest prompt to return to your draft. In
directory history, `Alt+Shift+↓` also works. Editing a result ends browsing.

**Retrieving the queue empties it.** Pi puts steering messages first, then
follow-ups, then your draft. Undo only affects edits you make after retrieval.
It can’t put messages back in the queue. Check the conversation before
resending. Pi may already be working on a message you retrieved.

**Missing an image?** History, `/tree` and `/fork` can restore images Pi saved
even if the original files are gone. A path alone stays text. If you see
`[missing image 1]`, you can’t send until you remove or replace it. Select the
label, press `Backspace` or `Delete` and reattach the image if needed.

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

**Image files.** Composer captures the image when you attach it. For prompts, it
uses the original path if the file still matches. If the file changed or
disappeared, or you pasted a screenshot, Composer uses a private temporary copy.

Copies live in `pi-composer/images/` under your system temp directory, or in
`/tmp/pi-composer-<uid>/images/` on Unix with a shared temp directory. They can
outlive the session. Composer leaves cleanup to the OS. Deleting a copy breaks
links to it, but doesn’t remove images Pi saved in your sessions.

**History.** Composer searches Pi’s local sessions and keeps no separate history
log. It reads session headers across projects to find your checkout. It records
skill and template commands in those sessions so you can recall what you typed
instead of the expanded text.

## Shortcuts and commands

This guide uses Unicode icons. The screenshot shows
[Nerd Font icons](#icon-style).

| Action                            | Default shortcut                               | Binding                   |
| --------------------------------- | ---------------------------------------------- | ------------------------- |
| `↩` Undo                          | `Ctrl+-` (`Ctrl+Z` on Windows, `Alt+Z` on WSL) | `tui.editor.undo`         |
| `↪` Redo                          | `Alt+R`                                        | `composer.redo`           |
| `▽` / `△` Stash or restore        | None                                           | `composer.stash`          |
| `◫` Review attachments            | None                                           | `composer.review`         |
| `◔` Search history                | None                                           | `composer.history`        |
| Previous prompt in this directory | `Alt+Shift+↑`                                  | `composer.previousPrompt` |
| Next prompt in this directory     | `Alt+Shift+↓`                                  | `composer.nextPrompt`     |

- `/composer-history` opens [History](#search-history) from an empty editor.
- `/composer-settings` changes the [icon style](#icon-style).

On macOS, use Option for `Alt`. If `Option+R` types `®`, set your terminal to
send Alt or Meta, or rebind Redo.

## Customize shortcuts

Add bindings to `~/.pi/agent/keybindings.json`, then run `/reload`. This example
assigns shortcuts to the three actions without defaults:

```json
{
  "composer.history": "alt+h",
  "composer.review": "alt+j",
  "composer.stash": "alt+s"
}
```

Use an array for multiple keys or `[]` to disable a Composer shortcut. To add
another Undo key without changing Pi’s `tui.editor.undo`, bind `composer.undo`.
Pi and other extensions take priority if they already use a key.

## Icon style

Run `/composer-settings` to switch between Unicode and Nerd Font icons globally
or for one project. Changes save immediately. Press `R` to reset the selected
scope.

Composer uses the first setting it finds:

1. `PI_COMPOSER_ICONS_STYLE` (`unicode` or `nerd`)
2. Project: `.pi/pi-composer.json`
3. Global: `~/.pi/agent/pi-composer.json`
4. Nerd Font if `PI_NERD_FONTS=1`, otherwise Unicode

Both files use a single top-level key: `{"icons.style": "nerd"}`.

## Related

For easier reading and navigation in Pi conversations, try
[Pi Presentable](https://github.com/reemus-dev/pi-presentable).
