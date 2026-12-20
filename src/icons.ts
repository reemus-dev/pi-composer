const unicode = {
  review: "◫",
  undo: "↩",
  stash: "▽",
  restore: "△",
  history: "◔",
  image: "▧",
  paste: "≡",
  focus: "›",
  checked: "✓",
  unchecked: "□",
  checkedBox: "[✓]",
  uncheckedBox: "[ ]",
  imageCount: (count: number) => `${count} img`,
};

export const ICONS = {
  unicode,
  nerd: {
    // Codicons: attach, discard, git_stash, git_stash_pop, history, chevron_right.
    review: "",
    undo: "",
    stash: "",
    restore: "",
    history: "",
    focus: "",
    // Font Awesome: image.
    image: "",
    // Material: note_text, checkbox_marked_outline, checkbox_blank_outline.
    paste: "󰎞",
    checked: "󰄵",
    unchecked: "󰄱",
    checkedBox: "󰄵",
    uncheckedBox: "󰄱",
    imageCount(count: number) {
      return `${this.image} ${count}`;
    },
  },
};

export type IconStyle = keyof typeof ICONS;
export type Icons = typeof unicode;
