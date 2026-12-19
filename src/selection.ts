import {
  type TUI,
  TuiAltScreen,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import {slice} from "./draft.js";
import type {Layout, Range} from "./layout.js";
import {copyDraft} from "./media.js";
import {words} from "./text.js";

export type Surface = {
  layout: Layout;
  x: number;
  y: number;
  first: number;
  height: number;
  onSelect?: () => void;
  copyTarget?: {row: number; left: number; right: number};
};

// Pi reports click counts on captured surfaces, but can't select their source.
function expand(layout: Layout, cell: Range, clicks: number): Range {
  const text = layout.draft
    .map((part) => (typeof part === "string" ? part : "\uFFFC"))
    .join("");
  if (clicks === 2) {
    const word = words.segment(text).containing(cell.start);
    if (!word || word.segment.endsWith("\n")) return cell;
    return {start: word.index, end: word.index + word.segment.length};
  }
  const start = text.slice(0, cell.start).lastIndexOf("\n") + 1;
  const newline = text.indexOf("\n", cell.start);
  const end = newline === -1 ? text.length : newline;
  return {start, end: text[end - 1] === "\r" ? end - 1 : end};
}

// Leave simple single-line drafts to Pi's native selection.
export class Selection {
  private drag?: {
    surface: Surface;
    anchor?: {x: number; y: number};
    range?: Range;
  };
  private draft?: Surface;
  private preview?: Surface;

  constructor(private readonly tui: TUI) {}

  clear() {
    if (!this.drag) return;
    this.drag = undefined;
    this.tui.requestRender();
  }

  update(draft: Surface, preview?: Surface) {
    this.draft = draft.layout.structured ? draft : undefined;
    this.preview = preview;
    const layout = this.drag?.surface.layout;
    if (layout !== draft.layout && layout !== preview?.layout) {
      this.drag = undefined;
    }
  }

  range(layout: Layout) {
    if (this.drag?.surface.layout === layout) return this.drag.range;
  }

  copy() {
    const {drag, tui} = this;
    if (
      !drag?.range ||
      !(tui instanceof TuiAltScreen) ||
      tui.hasActiveSelection()
    ) {
      return false;
    }
    const {start, end} = drag.range;
    void copyDraft(() => slice(drag.surface.layout.draft, start, end)).then(
      () => tui.flash("Copied!"),
      () => tui.flash("Copy failed"),
    );
    return true;
  }

  private begin(event: TuiMouseEvent, clicks: number) {
    const {type, x, y} = event;
    const copy = this.preview?.copyTarget;
    if (copy && y === copy.row && x >= copy.left && x < copy.right) return;
    this.clear();
    const surface = this.draft && y >= this.draft.y ? this.draft : this.preview;
    if (
      !surface ||
      event.button !== "left" ||
      x < surface.x ||
      y < surface.y ||
      y >= surface.y + surface.height
    ) {
      return;
    }
    surface.onSelect?.();
    if (type === "click") {
      const cell = surface.layout.cell(
        surface.first + y - surface.y,
        x - surface.x,
      );
      const range = expand(surface.layout, cell, clicks);
      if (range.end > range.start) {
        this.drag = {surface, range};
        this.autoCopy();
      }
      return {handled: true, render: true};
    }
    this.drag = {surface, anchor: {x, y}};
    return {capture: true};
  }

  handleMouse(event: TuiMouseEvent) {
    const {type, x, y} = event;
    const clicks = event.clickCount ?? 1;
    if (type === "press" || (type === "click" && clicks > 1)) {
      return this.begin(event, clicks);
    }
    const drag = this.drag;
    if (!drag?.anchor || (type !== "drag" && type !== "release")) return;
    const view = drag.surface;
    const row = Math.max(0, Math.min(y - view.y, view.height - 1));
    const anchor = view.layout.cell(
      view.first + drag.anchor.y - view.y,
      drag.anchor.x - view.x,
    );
    const focus = view.layout.cell(view.first + row, x - view.x);
    const start = Math.min(anchor.start, focus.start);
    const end = Math.max(anchor.end, focus.end);
    const moved = x !== drag.anchor.x || y !== drag.anchor.y;
    drag.range = moved && end > start ? {start, end} : undefined;
    if (type === "release") {
      drag.anchor = undefined;
      if (drag.range) {
        this.autoCopy();
      } else {
        this.clear();
      }
    }
    return {handled: true, render: true};
  }

  private autoCopy() {
    if (this.tui instanceof TuiAltScreen && this.tui.getCopyOnSelect()) {
      this.copy();
    }
  }
}
