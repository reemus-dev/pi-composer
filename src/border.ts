import type {CustomEditor, Theme} from "@earendil-works/pi-coding-agent";
import {
  truncateToWidth,
  type TuiMouseEvent,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type {Editing} from "./editing.js";
import type {Icons} from "./icons.js";

export type Action =
  | "history"
  | "stash"
  | "restore"
  | "undo"
  | "redo"
  | "review";
type Indicator = Parameters<CustomEditor["setWorkingStatusIndicator"]>[0];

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
    case "redo":
      return "Redo";
    case "history":
      return "Prompt history";
    case "review":
      return "Review attachments";
    case undefined:
      return editing.expandablePaste ? "paste again to expand" : "";
  }
}

const EDIT_HERE = " Edit here ";

export class ExternalEditRow {
  private buttonStart?: number;

  constructor(
    private readonly label: string,
    private readonly reclaim?: () => void,
  ) {}

  render(width: number, theme: Theme, border: Border, icons: Icons) {
    const rule = (line: string) => theme.fg("borderMuted", line);
    this.buttonStart =
      this.reclaim && width >= EDIT_HERE.length
        ? width - EDIT_HERE.length
        : undefined;
    const label = truncateToWidth(
      this.label,
      this.buttonStart ?? width,
      "…",
      true,
    );
    const button =
      this.buttonStart === undefined
        ? ""
        : theme.bg("selectedBg", theme.fg("accent", EDIT_HERE));
    return [
      border.render(width, 0, undefined, theme, rule, false, icons),
      theme.bg("customMessageBg", theme.fg("muted", label)) + button,
      rule("─".repeat(width)),
    ];
  }

  handleMouse(event: TuiMouseEvent) {
    if (
      event.type === "click" &&
      event.button === "left" &&
      event.y === 1 &&
      this.buttonStart !== undefined &&
      event.x >= this.buttonStart &&
      event.x < this.buttonStart + EDIT_HERE.length
    ) {
      this.reclaim?.();
    }
    return {handled: true};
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
    icons: Icons,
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
      if (editing.canRedo) button("redo", icons.redo);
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
