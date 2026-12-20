import type {CustomEditor, Theme} from "@earendil-works/pi-coding-agent";
import {visibleWidth} from "@earendil-works/pi-tui";
import type {Editing} from "./editing.js";

export type Action = "history" | "stash" | "restore" | "undo" | "review";
type Indicator = Parameters<CustomEditor["setWorkingStatusIndicator"]>[0];

const icons =
  process.env.PI_NERD_FONTS === "1"
    ? {
        history: "\uF1DA",
        stash: "\u{F0120}",
        restore: "\u{F011D}",
        undo: "\u{F054C}",
        review: "\uF0C6",
      }
    : {history: "◔", stash: "▽", restore: "△", undo: "↩", review: "◫"};

function hint(editing: Editing, hover?: Action) {
  switch (hover) {
    case "stash":
      return "Stash draft";
    case "restore":
      return editing.current.draft.length > 0
        ? "Append stashed draft"
        : "Restore draft";
    case "undo":
      return editing.cleared ? "Undo clear" : "Undo";
    case "history":
      return "Prompt history";
    case "review":
      return "Review attachments";
    case undefined:
      return editing.canExpand ? "paste again to expand" : "";
  }
}

export class Border {
  indicator: Indicator;
  hover?: Action;
  private readonly buttons = new Map<number, Action>();

  hit(column: number) {
    return this.buttons.get(column);
  }

  render(
    width: number,
    hidden: number,
    editing: Editing | undefined,
    theme: Theme,
    rule: (s: string) => string,
    review: boolean,
  ) {
    this.buttons.clear();

    const line = (n: number) => rule("─".repeat(Math.max(0, n)));
    const overflow = hidden > 0 ? ` ↑ ${hidden} more ` : "";
    const middle = Math.floor((width - visibleWidth(overflow)) / 2);

    let right = "";
    const button = (action: Action, icon: string) => {
      const cells = visibleWidth(icon) + 2;
      const start = width - (right ? visibleWidth(right) : 2) - cells;
      if (start < 1) return;
      for (let i = 0; i < cells; i++) this.buttons.set(start + i, action);

      const hovered = this.hover === action;
      const color =
        action === "restore" || action === "review" ? "accent" : "muted";
      const fg = theme.fg(hovered ? "text" : color, ` ${icon} `);
      right = (hovered ? theme.bg("selectedBg", fg) : fg) + (right || line(2));
    };

    if (editing) {
      button("history", icons.history);
      if (editing.current.stash) button("restore", icons.restore);
      else if (editing.current.draft.length > 0) button("stash", icons.stash);
      if (editing.canUndo) button("undo", icons.undo);
      if (review) button("review", icons.review);
    }

    const available = width - visibleWidth(right);
    const center = hidden > 0 && middle + visibleWidth(overflow) < available;
    const room = (center ? middle : available) - 5;
    const status = this.indicator;

    let left = "";
    if (status && room > 0) {
      let label = status.renderInBorder(room);
      if (visibleWidth(label) > room) {
        label = status.renderSpinnerInBorder(room);
      }
      if (label && visibleWidth(label) <= room) left = `${line(2)} ${label} `;
    }

    if (center && middle > visibleWidth(left)) {
      left += line(middle - visibleWidth(left)) + rule(overflow);
    }

    const minimum = visibleWidth(left) + 1;
    const label = editing ? hint(editing, this.hover) : "";
    if (
      label &&
      minimum + visibleWidth(label) + 3 <= width - visibleWidth(right)
    ) {
      right = theme.fg("muted", ` ${label} `) + line(1) + right;
    }

    return (
      left + line(width - visibleWidth(left) - visibleWidth(right)) + right
    );
  }
}
