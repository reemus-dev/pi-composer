# Changelog

## [0.3.0] - 2027-01-01

- Long pastes with text and images copied from Composer now collapse to one
  label, such as `[≡ +42 lines · 3 images]`. Short lists of captioned images
  stay visible.
- Paste again right away to expand the text with each image beside its caption.
  Send either way and Pi gets the same text and images, even if the temporary
  files have disappeared.

## [0.2.0] - 2026-12-29

- Scroll long drafts with the mouse wheel in fullscreen Pi without moving the
  cursor or changing your selection. Keep scrolling at either end to scroll the
  conversation.
- Double- and triple-clicks now select the word or line you first clicked, even
  if the editor recenters the draft after that click.
- Find mouse controls, shortcuts and recovery options in the reorganized README.

## [0.1.0] - 2026-12-22

First public release of Pi Composer, a replacement for Pi’s prompt editor.

- Stash a draft to ask a quick question, then restore it with its images.
- Preview screenshots, review image paths and copy text and images together.
- Search across sessions and projects with `/composer-history`. Load, append or
  copy a prompt without sending it.
- Undo a cleared draft and recover recent failed or queued messages with their
  attachments.
- Keep long pastes compact or open the full draft in your external editor.
- Click to edit, drag to copy and choose Unicode or Nerd Font icons with
  `/composer-settings`.
