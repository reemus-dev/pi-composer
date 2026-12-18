# Composer · Extension references

These are design and implementation examples, not dependencies or feature
commitments. Links point to the source revisions reviewed. We inspected code and
screenshots, not runtime compatibility. The [editor design](design.md) defines
Composer's behavior.

## Editor ownership and integration

- **Oh My Pi** · Its
  [range edits](https://github.com/can1357/oh-my-pi/blob/33862d04922447d596e13a110b2076b398159f10/packages/coding-agent/src/ui/composer/atom-doc.ts#L93-L181)
  extend a partial deletion to the whole chip. The
  [editing cases](https://github.com/can1357/oh-my-pi/blob/33862d04922447d596e13a110b2076b398159f10/packages/coding-agent/test/atoms-editor.test.ts#L25-L105)
  cover Undo and completion between identical labels with different contents.
  Borrow the cases, not the fork's
  [native chip support](https://github.com/can1357/oh-my-pi/blob/33862d04922447d596e13a110b2076b398159f10/packages/coding-agent/src/ui/composer/atom-decor.ts#L6-L15)
  or
  [structured queue](https://github.com/can1357/oh-my-pi/blob/33862d04922447d596e13a110b2076b398159f10/packages/coding-agent/test/atoms-queue.test.ts#L30-L55).
- **pi-neovim-editor** · Its
  [autocomplete controller](https://github.com/drew-council/pi-neovim-editor/blob/0a77ce052f760a7f163b8f69bda2dc4cb544b67a/src/autocomplete.ts#L146-L220)
  cancels stale requests and reuses Pi's provider and `SelectList` without Pi's
  text buffer. It targets Pi 0.86.x. For chips, compare the draft revision as
  well as the cursor: replacing a screenshot can leave the text unchanged. See
  [Oh My Pi's check for overlapping chips](https://github.com/can1357/oh-my-pi/blob/33862d04922447d596e13a110b2076b398159f10/packages/coding-agent/src/ui/composer/composer.tsx#L2270-L2280).
- **pi-rich-composer** · Its
  [compatibility check](https://github.com/ultr4nerd/pi-rich-composer/blob/04ca19da096a85f9cf22d0573070d896e6fded50/src/editor.ts#L16-L40)
  requires `buildVisualLineMap` to
  [style wrapped rows](https://github.com/ultr4nerd/pi-rich-composer/blob/04ca19da096a85f9cf22d0573070d896e6fded50/src/editor.ts#L327-L351).
  [Upstream Pi](https://github.com/earendil-works/pi/blob/771646c50f1df26002779bd8f2e89f060e61b4bd/packages/tui/src/components/editor.ts#L1780-L1824)
  replaced that private method with a shared layout. Reuse the idea, not the
  private method.
- **paco** · A
  [simulated click](https://github.com/RoacherM/paco/blob/1c3e0307b5f16b6cd9235651ea1168d8cc97673d/src/tui/paste-chips.ts#L591-L623)
  checks whether a press hit a chip but can move the cursor to another line
  before a drag. Use the layout to locate a chip without moving the cursor.

## Editor layout and responsiveness

- **Nick Nisi's Composer** ·
  [Working status and zero padding](https://github.com/nicknisi/pi-extensions/blob/0f60d2693eeed7d4b17529878d87b93dacd46347/packages/composer/editor.ts#L76-L87)
  use public hooks. Pi reapplies its padding setting after construction, so
  setting it once in the constructor isn't enough.

- **pi-powerline** · Compare the
  [prompt gutter](https://github.com/jwu/pi-powerline/blob/831365f53e8eed316119f47421467d5eb0c74052/assets/pi-powerline.png)
  with Pi's plain input. A single `❯` marks the first line. Continuation lines
  align with the text. The
  [renderer](https://github.com/jwu/pi-powerline/blob/831365f53e8eed316119f47421467d5eb0c74052/extensions/editor.ts#L19-L61)
  builds fresh rows instead of mutating Pi's cached output, but redrawing both
  borders loses the hidden-line counts.
- **pi-powerline-footer** · See how it
  [reuses Pi's working indicator](https://github.com/nicobailon/pi-powerline-footer/blob/eeacaa2ca5097328c548d85f8173f033f6752d81/bash-mode/editor.ts#L125-L144)
  at the final border width and
  [defers status updates while typing](https://github.com/nicobailon/pi-powerline-footer/blob/eeacaa2ca5097328c548d85f8173f033f6752d81/index.ts#L1306-L1339).
  Its
  [inset bottom border](https://github.com/nicobailon/pi-powerline-footer/blob/eeacaa2ca5097328c548d85f8173f033f6752d81/index.ts#L3504-L3545)
  leaves no full-width rule for Presentable. Both Powerline extensions install
  editors, so don't assume they can run alongside Composer as footers alone.

## Image editing, paste and delivery

- **Oh My Pi** ·
  [Slow paste cases](https://github.com/can1357/oh-my-pi/blob/33862d04922447d596e13a110b2076b398159f10/packages/coding-agent/test/input-controller-paste-burst.test.ts#L94-L147)
  delay image loading, press Enter and type the next draft before loading
  finishes. Check that the first message includes the entire batch and none of
  the later typing.
- **pi-rich-composer** · Compare
  [path parsing](https://github.com/ultr4nerd/pi-rich-composer/blob/04ca19da096a85f9cf22d0573070d896e6fded50/src/images.ts#L137-L190)
  and
  [starting image reads at attachment time](https://github.com/ultr4nerd/pi-rich-composer/blob/04ca19da096a85f9cf22d0573070d896e6fded50/src/images.ts#L236-L250)
  with
  [paco's header check](https://github.com/RoacherM/paco/blob/1c3e0307b5f16b6cd9235651ea1168d8cc97673d/src/tui/paste-chips.ts#L240-L262).
  Check the file type before reading an entire non-image file. Composer also
  accepts mixed batches and keeps non-image paths as text.

- **pi-paster** ·
  [Screenshot](https://github.com/beowulf11/pi-paster/blob/4e72ca17e04831ccb2b9b75cedb4bbb69967273a/docs/preview.png)
  of two chips with one active preview. Compare
  [atomic movement and deletion](https://github.com/beowulf11/pi-paster/blob/4e72ca17e04831ccb2b9b75cedb4bbb69967273a/src/editor.ts#L221-L304)
  and
  [preview sizing](https://github.com/beowulf11/pi-paster/blob/4e72ca17e04831ccb2b9b75cedb4bbb69967273a/src/preview.ts#L149-L197)
  using terminal cell dimensions and image aspect ratio. Its
  [submit hook](https://github.com/beowulf11/pi-paster/blob/4e72ca17e04831ccb2b9b75cedb4bbb69967273a/src/index.ts#L159-L196)
  can add paths to the prompt, but it also queues a separate follow-up for a
  preview when busy. Leave previews out of delivery.
- **pi-image-paste-cards** ·
  [Text fallback](https://github.com/ImSven/pi-image-paste-cards/blob/7b9ba944e43b577e3c25443f46aa8d9d6cc099fd/docs/card.png)
  shows the image number and dimensions without graphics. It
  [buffers keys](https://github.com/ImSven/pi-image-paste-cards/blob/7b9ba944e43b577e3c25443f46aa8d9d6cc099fd/extensions/image-paste.ts#L472-L496)
  while loading an image, then
  [replays them even after failure](https://github.com/ImSven/pi-image-paste-cards/blob/7b9ba944e43b577e3c25443f46aa8d9d6cc099fd/extensions/image-paste.ts#L295-L330).
  Try paste → immediate Enter with both a slow image and an unreadable one. A
  failed attachment must not turn Enter into a text-only send.
- **pi-power-paste** · The Windows
  [clipboard probe](https://github.com/LvFireFly/pi-power-paste/blob/5846c53dad166285f171cd4fbc48eaeca99f9f15/extensions/index.ts#L44-L81)
  checks file lists before bitmaps and text. Compare its
  [mixed batch handling](https://github.com/LvFireFly/pi-power-paste/blob/5846c53dad166285f171cd4fbc48eaeca99f9f15/extensions/index.ts#L218-L317)
  with Composer's one Undo per paste. It inserts files individually and can
  embed text file contents where Composer should keep literal paths.
- **pi-paste-image** · A
  [small Windows clipboard reader](https://github.com/penniey/pi-paste-image/blob/3b332d649c4873efb6635d392c5cd332e3f37f7c/src/index.ts#L16-L69)
  writes a PNG and appends its path to the draft. No image block reaches Pi
  through this extension. Distinguish an empty clipboard from a failed read.
- **pi-screenshots-picker** · The
  [recent capture browser](https://github.com/Graffioh/pi-screenshots-picker/blob/254aee1ce011a683ba5a5b33dfac591e43bbd5b1/index.ts#L1033-L1168)
  pairs a list with a preview. It
  [stages pixels immediately](https://github.com/Graffioh/pi-screenshots-picker/blob/254aee1ce011a683ba5a5b33dfac591e43bbd5b1/index.ts#L643-L670),
  so
  [Esc closes the picker](https://github.com/Graffioh/pi-screenshots-picker/blob/254aee1ce011a683ba5a5b33dfac591e43bbd5b1/index.ts#L1402-L1414)
  without clearing images destined for the
  [next input](https://github.com/Graffioh/pi-screenshots-picker/blob/254aee1ce011a683ba5a5b33dfac591e43bbd5b1/index.ts#L411-L430).
  Keep tentative selections separate from the draft until acceptance.

## Queue recovery · The unresolved case

[Pi 1.10 joins queued text and the draft](https://github.com/earendil-works/pi/blob/v1.10.0/packages/coding-agent/src/modes/interactive/interactive-mode.ts#L5080-L5098).
None of these examples establishes which image belongs to which message when
both come back as `Check [Image 1]`.

- [pi-paster's store](https://github.com/beowulf11/pi-paster/blob/4e72ca17e04831ccb2b9b75cedb4bbb69967273a/src/store.ts#L3-L39)
  uses different numbers across the session. Typing a live label can match a
  stored image. The label alone cannot prove an attachment exists.
- [pi-image-paste-cards renumbers on send](https://github.com/ImSven/pi-image-paste-cards/blob/7b9ba944e43b577e3c25443f46aa8d9d6cc099fd/extensions/image-paste.ts#L520-L558)
  and
  [matches by text for cleanup](https://github.com/ImSven/pi-image-paste-cards/blob/7b9ba944e43b577e3c25443f46aa8d9d6cc099fd/extensions/image-paste.ts#L355-L377).
  Identical captions can release the wrong image if delivery order changes.

Before choosing how to track attachments, try
[review case 3](design.md#3-retrieve-identical-captions-with-different-screenshots)
with the follow-up submitted **before** the steering message. Pi returns the
steering message first. A solution based on submission order would swap them.

## History search and draft recovery

- **pi-input-history** ·
  [One-result search](https://github.com/ouzhenkun/pi-input-history/blob/a322044eb7bfc769680609501667f17f9f67b168/assets/screenshot.png)
  suits narrow screens.
  [Open near the highlighted match](https://github.com/ouzhenkun/pi-input-history/blob/a322044eb7bfc769680609501667f17f9f67b168/index.ts#L493-L508)
  and let readers scroll the preview independently. Its
  [history loader](https://github.com/ouzhenkun/pi-input-history/blob/a322044eb7bfc769680609501667f17f9f67b168/index.ts#L548-L620)
  takes only the first nonempty text block and merges identical text. Keep
  distinct messages. Try
  [loading history while a dialog is open](https://github.com/ouzhenkun/pi-input-history/blob/a322044eb7bfc769680609501667f17f9f67b168/tests/startup.test.mjs#L93-L119).
- **Kendex pi-prompt-stash** ·
  [Compact result rows](https://github.com/vanillagreencom/kendex/blob/c6e6025e5a9bdf09197682468e44ade60c4b55f8/pi-extensions/pi-prompt-stash/extensions/prompt-stash.ts#L383-L422)
  pair a first line with a line count.
  [Reserve space for controls](https://github.com/vanillagreencom/kendex/blob/c6e6025e5a9bdf09197682468e44ade60c4b55f8/pi-extensions/pi-prompt-stash/extensions/__tests__/popup-render.test.ts#L56-L78)
  so paging never hides the selected row. Its
  [async save guard](https://github.com/vanillagreencom/kendex/blob/c6e6025e5a9bdf09197682468e44ade60c4b55f8/pi-extensions/pi-prompt-stash/extensions/prompt-stash.ts#L533-L547)
  protects newer typing. Consider changes to attachments as well as text.
- **Nick Nisi's stash** ·
  [Park a draft, ask a side question, then resume](https://github.com/nicknisi/pi-extensions/blob/0f60d2693eeed7d4b17529878d87b93dacd46347/packages/stash/index.ts#L206-L254).
  It automatically restores into an empty editor after an interactive send.
  Compare that timing with Composer's explicit Restore action.
- **UniPi input-shortcuts** ·
  [Show how to recover a cleared draft](https://github.com/Neuron-Mr-White/UniPi/blob/ec5ef69485b866eada2b7337c3efc357fb742d5f/packages/input-shortcuts/src/cleared-input.ts#L29-L86).
  It records unsent text in history before Pi handles the key. Composer needs
  confirmation that Pi actually cleared the draft. UniPi's
  [shortcut menu](https://github.com/Neuron-Mr-White/UniPi/blob/ec5ef69485b866eada2b7337c3efc357fb742d5f/packages/input-shortcuts/src/chord-overlay.ts#L137-L146)
  dismisses the overlay before acting on the editor.
