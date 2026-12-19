import type {KeybindingsManager, Theme} from "@earendil-works/pi-coding-agent";
import {
  isKeyRelease,
  isKeyRepeat,
  Key,
  matchesKey,
  replaceControlCharacters,
  sliceByColumn,
  truncateToWidth,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import type {Picture} from "./draft.js";
import {preview} from "./preview.js";

type Item = {picture: Picture; path: string};
const SELECT_ALL = -2;
const DESELECT_ALL = -1;

export class Review {
  private readonly selected: Set<number>;
  private focus = 0;
  private first = 0;
  private escaped = false;
  private readonly targets = new Map<number, number>();
  private listWidth = 0;
  private confirm?: {y: number; x: number; width: number};
  private bodyHeight = 0;

  constructor(
    private readonly tui: TUI,
    private readonly theme: Theme,
    private readonly keys: KeybindingsManager,
    private readonly items: readonly Item[],
    private readonly done: (selected: ReadonlySet<number>) => void,
  ) {
    this.selected = new Set(items.keys());
  }

  private activate() {
    if (this.focus === SELECT_ALL) {
      for (const index of this.items.keys()) this.selected.add(index);
    } else if (this.focus === DESELECT_ALL) {
      this.selected.clear();
    } else if (!this.selected.delete(this.focus)) {
      this.selected.add(this.focus);
    }
  }

  private move(index: number) {
    this.focus = Math.max(SELECT_ALL, Math.min(index, this.items.length - 1));
  }

  handleInput(data: string) {
    if (isKeyRelease(data)) return;
    if (matchesKey(data, Key.escape)) {
      if (isKeyRepeat(data)) return;
      if (this.escaped) this.done(new Set());
      else this.escaped = true;
      return;
    }
    this.escaped = false;
    if (this.keys.matches(data, "tui.select.up")) this.move(this.focus - 1);
    else if (this.keys.matches(data, "tui.select.down")) {
      this.move(this.focus + 1);
    } else if (matchesKey(data, Key.home)) this.move(SELECT_ALL);
    else if (matchesKey(data, Key.end)) this.move(this.items.length - 1);
    else if (matchesKey(data, Key.space)) this.activate();
    else if (
      this.keys.matches(data, "tui.select.confirm") ||
      matchesKey(data, Key.enter)
    ) {
      this.done(this.selected);
    }
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (event.type === "click" || event.type === "press") this.escaped = false;
    if (event.type === "wheel") {
      this.move(this.focus + (event.wheelDelta ?? 0));
    } else if (event.type === "click" && event.button === "left") {
      const confirm = this.confirm;
      if (
        confirm &&
        event.y === confirm.y &&
        event.x >= confirm.x &&
        event.x < confirm.x + confirm.width
      ) {
        this.done(this.selected);
        return {handled: true};
      }
      const target = this.targets.get(event.y);
      if (target !== undefined && event.x >= 0 && event.x < this.listWidth) {
        this.focus = target;
        this.activate();
      }
    }
    return {handled: true};
  }

  private list(top: number, height: number) {
    const width = this.listWidth;
    const lines: string[] = [];
    const add = (index: number, label: string) => {
      this.targets.set(top + lines.length, index);
      const active = index === this.focus;
      const marker = active ? this.theme.fg("accent", "› ") : "  ";
      const line = truncateToWidth(marker + label, width, "…", true);
      lines.push(active ? this.theme.bg("selectedBg", line) : line);
    };
    add(SELECT_ALL, "Select all");
    add(DESELECT_ALL, "Deselect all");

    const count = height - lines.length;
    const lastStart = Math.min(this.focus, this.items.length - count);
    this.first = Math.max(
      0,
      this.focus - count + 1,
      Math.min(this.first, lastStart),
    );
    for (const [offset, item] of this.items
      .slice(this.first, this.first + count)
      .entries()) {
      const index = this.first + offset;
      const check = this.selected.has(index)
        ? this.theme.fg("accent", "[✓] ")
        : "[ ] ";
      const path = replaceControlCharacters(item.path);
      const size = visibleWidth(path);
      const room = width - 6;
      const name =
        size > room && room > 1
          ? "…" + sliceByColumn(path, size - room + 1, room - 1, true)
          : path;
      add(index, check + name);
    }
    return lines;
  }

  private hints(width: number, height: number) {
    const accent = (text: string) => this.theme.fg("accent", text);
    const muted = (text: string) => this.theme.fg("muted", text);
    const confirm = this.keys.getKeys("tui.select.confirm")[0] ?? "enter";
    const enter =
      accent(confirm === "enter" ? "Enter" : confirm) + muted(" Continue");
    const escape =
      accent(this.escaped ? "Esc again" : "Esc twice") +
      muted(" · Keep all as paths");
    const up = this.keys.getKeys("tui.select.up")[0];
    const down = this.keys.getKeys("tui.select.down")[0];
    const move =
      up === "up" && down === "down"
        ? "↑↓"
        : [up, down].filter(Boolean).join("/");
    const controls =
      accent(move) + muted(" Move  ") + accent("Space") + muted(" Toggle");
    const jumps = accent("Home/End") + muted(" First/last  ");
    const apply = enter + "  " + escape;
    const full = controls + "  " + apply;
    if (visibleWidth(jumps + full) <= width) return [jumps + full];
    if (visibleWidth(full) <= width) return [full];
    if (height === 5 && visibleWidth(apply) > width) {
      return [this.escaped ? escape : enter + muted("  Esc twice")];
    }
    const footer = visibleWidth(apply) <= width ? [apply] : [enter, escape];
    if (height >= 9) {
      footer.unshift(
        visibleWidth(jumps + controls) <= width ? jumps + controls : controls,
      );
    }
    return footer;
  }

  render(width: number, reserved: number): string[] {
    this.targets.clear();
    if (width < 1) return [];
    const height = Math.max(
      5,
      Math.min(22, this.tui.terminal.rows - reserved - 4),
    );
    const muted = (text: string) => this.theme.fg("muted", text);
    const border = (text: string) => this.theme.fg("borderMuted", text);
    const footer = this.hints(width, height);
    const title =
      border("── ") +
      this.theme.fg("accent", this.theme.bold("Review attachments")) +
      muted(`  ${this.selected.size}/${this.items.length} selected `);
    const explanation = wrapTextWithAnsi(
      "Selected images go to the agent as attachments. Unselected paths remain text.",
      width,
    );
    const header: string[] = [];
    if (height >= 5 + footer.length + explanation.length) {
      header.push(
        title + border("─".repeat(Math.max(0, width - visibleWidth(title)))),
      );
    }
    if (height >= 3 + footer.length + explanation.length) {
      header.push(...explanation.map(muted));
    } else header.push(muted("Checked: attach · Unchecked: text"));

    const split = width >= 76;
    this.listWidth = split ? Math.floor(width * 0.4) : width;
    const room = height - header.length - footer.length;
    const showPath =
      room >= 6 &&
      this.items.some(({path}) => visibleWidth(path) + 6 > this.listWidth);
    const body = room - Number(showPath);
    const listHeight = split
      ? body
      : Math.min(body, Math.max(3, Math.floor(body / 2)));
    const lines = this.list(header.length, listHeight);
    const index = Math.max(0, this.focus);
    const item = this.items[index];
    const x = split ? this.listWidth + 3 : 0;
    const detail = item
      ? preview(
          item.picture,
          index + 1,
          width - x,
          split ? body : body - lines.length,
          this.theme,
        )
      : [];
    if (split) {
      const divider = border(" │ ");
      const blank = " ".repeat(this.listWidth);
      for (let i = 0; i < Math.max(lines.length, detail.length); i++) {
        lines[i] = (lines[i] ?? blank) + divider + (detail[i] ?? "");
      }
    } else {
      lines.push(...detail);
    }
    // Keep click targets steady when the next preview is shorter.
    this.bodyHeight = Math.min(body, Math.max(this.bodyHeight, lines.length));
    while (lines.length < this.bodyHeight) lines.push("");
    if (showPath && item) {
      lines.push(
        muted(truncateToWidth(replaceControlCharacters(item.path), width)),
      );
    }
    const action = footer.findIndex((line) => line.includes(" Continue"));
    const label = this.keys.getKeys("tui.select.confirm")[0] ?? "enter";
    const key = label === "enter" ? "Enter" : label;
    const actionLine = footer[action];
    this.confirm = actionLine
      ? {
          y: header.length + lines.length + action,
          x: visibleWidth(actionLine.slice(0, actionLine.indexOf(key))),
          width: visibleWidth(key + " Continue"),
        }
      : undefined;
    return [
      ...header.map((line) => truncateToWidth(line, width)),
      ...lines,
      ...footer.map((line) => truncateToWidth(line, width)),
    ];
  }
}
