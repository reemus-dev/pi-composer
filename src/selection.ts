import {
  type TUI,
  TuiAltScreen,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import {slice} from "./draft.js";
import type {Layout, Range} from "./layout.js";
import {copyDraft} from "./media.js";

export type Surface = {
  layout: Layout;
  x: number;
  y: number;
  first: number;
  height: number;
};

// Pi copies rendered cells. Capture drags over structured content before
// those cells lose the distinction between chips and literal labels.
export class Selection {
  private drag?: {surface: Surface; x: number; y: number; range?: Range};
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

  handleMouse(event: TuiMouseEvent) {
    const {type, x, y} = event;
    if (type === "press") {
      this.clear();
      const surface =
        this.draft && y >= this.draft.y ? this.draft : this.preview;
      if (
        !surface ||
        event.button !== "left" ||
        x < surface.x ||
        y < surface.y ||
        y >= surface.y + surface.height
      ) {
        return;
      }
      this.drag = {surface, x, y};
      return {capture: true};
    }
    const drag = this.drag;
    if (!drag || (type !== "drag" && type !== "release")) return;
    const view = drag.surface;
    const row = Math.max(0, Math.min(y - view.y, view.height - 1));
    const anchor = view.layout.cell(
      view.first + drag.y - view.y,
      drag.x - view.x,
    );
    const focus = view.layout.cell(view.first + row, x - view.x);
    const start = Math.min(anchor.start, focus.start);
    const end = Math.max(anchor.end, focus.end);
    const moved = x !== drag.x || y !== drag.y;
    drag.range = moved && end > start ? {start, end} : undefined;
    if (type === "release") {
      if (!drag.range) this.clear();
      else if (this.tui instanceof TuiAltScreen && this.tui.getCopyOnSelect()) {
        this.copy();
      }
    }
    return {handled: true, render: true};
  }
}
