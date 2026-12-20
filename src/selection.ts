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
  scroll: (first: number) => void;
  onSelect?: () => void;
  copyTarget?: {row: number; left: number; right: number};
};

/**
 * Expands a click to a word or line. Pi reports click counts on captured
 * surfaces, but can't select their source.
 */
function expand(layout: Layout, cell: Range, clicks: number): Range {
  if (cell.start === cell.end) return cell;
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

export class Selection {
  private drag?: {
    surface: Surface;
    anchor?: {x: number; y: number; row: number; cell: Range};
    range?: Range;
  };
  private timer?: ReturnType<typeof setTimeout>;
  private draft?: Surface;
  private preview?: Surface;

  constructor(private readonly tui: TUI) {}

  clear() {
    if (!this.drag) return;
    clearTimeout(this.timer);
    this.drag = undefined;
    this.tui.requestRender();
  }

  update(draft: Surface, preview?: Surface) {
    this.draft = draft;
    this.preview = preview;
    if (!this.drag) return;

    const layout = this.drag.surface.layout;
    if (layout === draft.layout) this.drag.surface = draft;
    else if (preview && layout === preview.layout) this.drag.surface = preview;
    else this.clear();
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
    const row = surface.first + y - surface.y;
    const cell = surface.layout.cell(row, x - surface.x);

    if (type === "click") {
      const range = expand(surface.layout, cell, clicks);
      if (range.end > range.start) {
        this.drag = {surface, range};
        this.autoCopy();
      }
      return {handled: true, render: true};
    }

    this.drag = {surface, anchor: {x, y, row, cell}};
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

    clearTimeout(this.timer);
    this.extend(x, y, type);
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

  private extend(x: number, y: number, phase: "drag" | "release" | "scroll") {
    const drag = this.drag;
    if (!drag?.anchor) return;
    const {surface: view, anchor} = drag;
    const last = view.height - 1;
    const relative = y - view.y;

    // Only vertical movement starts scrolling. Once scrolling, either edge
    // can bring the anchor back into view, even after it leaves the screen.
    let direction = 0;
    if (y !== anchor.y || view.first + relative !== anchor.row) {
      if (relative <= 0 && view.first > 0) direction = -1;
      if (relative >= last && view.first + last + 1 < view.layout.height) {
        direction = 1;
      }
    }

    if (phase === "scroll" && direction) {
      view.first += direction;
      view.scroll(view.first);
      this.tui.requestRender();
    }

    const row = view.first + Math.max(0, Math.min(relative, last));
    let column = x - view.x;
    if (relative < 0) column = -1;
    if (relative > last) column = Infinity;

    const focus = view.layout.cell(row, column);
    const start = Math.min(anchor.cell.start, focus.start);
    const end = Math.max(anchor.cell.end, focus.end);
    const moved = x !== anchor.x || view.first + relative !== anchor.row;
    drag.range = moved && end > start ? {start, end} : undefined;

    if (!direction || phase === "release") return;
    this.timer = setTimeout(
      () => this.extend(x, y, "scroll"),
      phase === "drag" ? 250 : 75,
    );
    this.timer.unref();
  }

  private autoCopy() {
    if (this.tui instanceof TuiAltScreen && this.tui.getCopyOnSelect()) {
      this.copy();
    }
  }
}
