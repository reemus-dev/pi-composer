import {basename} from "node:path";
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
import type {Icons} from "./icons.js";
import {preview} from "./preview.js";

type Item = {path: string; size: number; load(): Promise<Picture>};

const SELECT_ALL = -2;
const DESELECT_ALL = -1;

export class Review {
  private readonly selected: Set<number>;
  private focus = 0;
  private first = 0;
  /** Escape was pressed once. A second press keeps every path as text. */
  private escaped = false;

  /** Item or bulk action at each clickable row. */
  private readonly targets = new Map<number, number>();
  private listWidth = 0;
  private confirm?: {y: number; x: number; width: number};
  private bodyHeight = 0;

  private disposed = false;
  private loading = false;
  /** `null` when the file couldn't be read. */
  private picture?: Picture | null;

  constructor(
    private readonly tui: TUI,
    private readonly theme: Theme,
    private readonly keys: KeybindingsManager,
    private readonly items: readonly Item[],
    private readonly icons: Icons,
    private readonly done: (selected: ReadonlySet<number>) => void,
  ) {
    this.selected = new Set(items.keys());
  }

  dispose() {
    this.disposed = true;
    this.picture = undefined;
  }

  // ─── Preview ───

  /**
   * Loads one file at a time. If focus changes, the next load skips directly to
   * the latest file.
   */
  private async load(item: Item) {
    this.loading = true;
    let picture: Picture | null;
    try {
      picture = await item.load();
    } catch {
      picture = null;
    }

    this.loading = false;
    if (this.disposed) return;
    if (item === this.items[this.focus]) this.picture = picture;
    this.tui.requestRender();
  }

  private detail(item: Item, width: number, height: number) {
    if (height < 1 || this.disposed) return [];

    const name = replaceControlCharacters(basename(item.path));
    if (!this.picture) {
      if (this.picture === null) {
        return [
          this.theme.fg(
            "error",
            truncateToWidth(`Preview unavailable · ${name}`, width),
          ),
        ];
      }
      if (!this.loading) void this.load(item);
      return [
        this.theme.fg("muted", truncateToWidth(`Loading… ${name}`, width)),
      ];
    }

    // Attachment numbers only exist once the selection is merged into the draft.
    const lines = preview(this.picture, 1, width, height, this.theme);
    const size = `${Math.ceil(item.size / 1024)} KB`;
    lines.pop();
    lines.push(
      this.theme.fg("muted", truncateToWidth(`${name}  ·  ${size}`, width)),
    );

    return lines;
  }

  // ─── Input ───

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
    const next = Math.max(SELECT_ALL, Math.min(index, this.items.length - 1));
    if (next !== this.focus) this.picture = undefined;
    this.focus = next;
  }

  handleInput(data: string) {
    if (this.disposed || isKeyRelease(data)) return;
    if (matchesKey(data, Key.escape)) {
      if (isKeyRepeat(data)) return;
      if (this.escaped) this.done(new Set());
      else this.escaped = true;
      return;
    }

    this.escaped = false;
    if (this.keys.matches(data, "tui.select.up")) {
      this.move(this.focus - 1);
    } else if (this.keys.matches(data, "tui.select.down")) {
      this.move(this.focus + 1);
    } else if (matchesKey(data, Key.home)) {
      this.move(SELECT_ALL);
    } else if (matchesKey(data, Key.end)) {
      this.move(this.items.length - 1);
    } else if (matchesKey(data, Key.space)) {
      this.activate();
    } else if (
      this.keys.matches(data, "tui.select.confirm") ||
      matchesKey(data, Key.enter)
    ) {
      this.done(this.selected);
    }
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (this.disposed) return {handled: true};

    if (
      event.type === "click" ||
      event.type === "press" ||
      event.type === "wheel"
    ) {
      this.escaped = false;
    }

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
        this.move(target);
        this.activate();
      }
    }

    return {handled: true};
  }

  // ─── Layout ───

  private list(top: number, height: number) {
    const width = this.listWidth;
    const lines: string[] = [];

    const add = (index: number, label: string) => {
      this.targets.set(top + lines.length, index);
      const active = index === this.focus;
      const marker = active
        ? this.theme.fg("accent", this.icons.focus + " ")
        : "  ";
      const line = truncateToWidth(marker + label, width, "…", true);
      lines.push(active ? this.theme.bg("selectedBg", line) : line);
    };

    const position = `${Math.max(0, this.focus) + 1}/${this.items.length}`;
    const gap = width - 12 - position.length;
    add(
      SELECT_ALL,
      "Select all" +
        (gap > 0 ? " ".repeat(gap) + this.theme.fg("muted", position) : ""),
    );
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
      const selected = this.selected.has(index);
      const box =
        (selected ? this.icons.checkedBox : this.icons.uncheckedBox) + " ";
      const check = selected ? this.theme.fg("accent", box) : box;

      const path = replaceControlCharacters(item.path);
      const size = visibleWidth(path);
      const room = width - 2 - visibleWidth(box);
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
    const key = this.keys.getKeys("tui.select.confirm")[0] ?? "enter";
    const enter = accent(key === "enter" ? "Enter" : key) + muted(" Continue");
    const escape =
      accent(this.escaped ? "Esc again" : "Esc twice") +
      muted(width >= 29 ? " · Keep all as paths" : " · Paths only");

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

    const footer: string[] = [];
    let prefix = "";
    if (visibleWidth(jumps + full) <= width) {
      prefix = jumps + controls + "  ";
    } else if (visibleWidth(full) <= width) {
      prefix = controls + "  ";
    } else if (height >= 9 && visibleWidth(controls) <= width) {
      footer.push(
        visibleWidth(jumps + controls) <= width ? jumps + controls : controls,
      );
    }

    const confirm = {
      y: footer.length,
      x: visibleWidth(prefix),
      width: Math.min(width, visibleWidth(enter)),
    };

    if (visibleWidth(apply) <= width) {
      footer.push(prefix + apply);
    } else if (height > 5) {
      footer.push(enter, escape);
    } else if (this.escaped) {
      return {footer: [escape], confirm: undefined};
    } else {
      const hint =
        width >= visibleWidth(enter) + 11 ? "  Esc twice" : "  Esc ×2";
      footer.push(enter + muted(hint));
    }

    return {footer, confirm};
  }

  render(width: number, reserved: number): string[] {
    this.targets.clear();
    this.confirm = undefined;
    if (width < 1) return [];

    const height = Math.max(
      5,
      Math.min(22, this.tui.terminal.rows - reserved - 4),
    );

    const muted = (text: string) => this.theme.fg("muted", text);
    const border = (text: string) => this.theme.fg("borderMuted", text);
    const {footer, confirm} = this.hints(width, height);

    const title =
      border("── ") +
      this.theme.fg("accent", this.theme.bold("Review attachments")) +
      muted(`  ${this.selected.size}/${this.items.length} selected `);
    const explanation = wrapTextWithAnsi(
      "Selected images go to the agent as attachments. Unselected paths remain text.",
      width,
    );

    const header: string[] = [];
    if (
      width >= visibleWidth(title) &&
      height >= 5 + footer.length + explanation.length
    ) {
      header.push(
        title + border("─".repeat(Math.max(0, width - visibleWidth(title)))),
      );
    }
    if (height >= 3 + footer.length + explanation.length) {
      header.push(...explanation.map(muted));
    } else {
      header.push(
        muted(
          width >= 33
            ? "Checked: attach · Unchecked: text"
            : `${this.icons.checked} Attach · ${this.icons.unchecked} Text`,
        ),
      );
    }

    const split = width >= 76;
    this.listWidth = split ? Math.floor(width * 0.4) : width;
    const room = height - header.length - footer.length;
    const showPath =
      room >= 6 &&
      this.items.some(({path}) => visibleWidth(path) + 6 > this.listWidth);
    const body = room - Number(showPath);
    const listHeight = split
      ? body
      : Math.max(3, 2 + Math.floor((body - 2) / 2));

    const lines = this.list(header.length, listHeight);
    const item = this.items[this.focus];
    const x = split ? this.listWidth + 3 : 0;
    const detail = item
      ? this.detail(item, width - x, split ? body : body - lines.length)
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

    if (showPath) {
      lines.push(
        item
          ? muted(truncateToWidth(replaceControlCharacters(item.path), width))
          : "",
      );
    }

    if (confirm) {
      this.confirm = {...confirm, y: header.length + lines.length + confirm.y};
    }

    return [
      ...header.map((line) => truncateToWidth(line, width)),
      ...lines,
      ...footer.map((line) => truncateToWidth(line, width)),
    ];
  }
}
