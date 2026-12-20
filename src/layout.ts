import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  CURSOR_MARKER,
  mixColors,
  renderFakeCursor,
  replaceControlCharacters,
  rgbColor,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {type Chip, type Draft, numbered, size} from "./draft.js";
import {ICONS, type Icons} from "./icons.js";
import {graphemes} from "./text.js";

type Stop = {
  /** Offset in the draft, where a chip counts as one. */
  offset: number;
  column: number;
  text: string;
  chip?: Chip["type"];
  match?: boolean;
  /** Offset in the labelled text, where a chip counts as its whole label. */
  source: number;
};

export type Range = {start: number; end: number};

/** The editing cursor. `selected` means it has selected the chip it's on. */
type Caret = {offset: number; selected: boolean; focused: boolean};

type RenderOptions = {
  theme: Theme;
  firstRow: number;
  count: number;
  /** Omit it for text that isn't being edited. */
  caret?: Caret;
  selection?: Range;
};

function fitLabel(
  label: string,
  chip: Chip,
  number: number,
  width: number,
  icons: Icons,
) {
  if (visibleWidth(label) <= width) return label;
  if (chip.type === "paste") {
    return width >= 3 ? `[${icons.paste}]` : icons.paste;
  }
  if (chip.type === "image") return `${icons.image}${number}`.slice(0, width);
  const short = `missing ${number}`;
  if (short.length + 2 <= width) return `[${short}]`;
  if (short.length <= width) return short;
  return `!${number}`.slice(0, width);
}

function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === "object"
    ? Reflect.get(value, key)
    : undefined;
}

/**
 * [UNTIL] Pi exposes the terminal background. This reuses the report behind
 * `theme.colors`.
 */
function terminalBackground(resolved: unknown) {
  const bg = field(field(resolved, "terminal"), "background");
  const r = field(bg, "r");
  const g = field(bg, "g");
  const b = field(bg, "b");
  if (typeof r === "number" && typeof g === "number" && typeof b === "number") {
    return rgbColor(r, g, b);
  }
}

function paint(stop: Stop, active: boolean, selected: boolean, theme: Theme) {
  if (!stop.chip) {
    if (active) return renderFakeCursor(stop.text || " ");
    return stop.match ? theme.bold(theme.fg("accent", stop.text)) : stop.text;
  }

  const fg = stop.chip === "missing" ? "error" : "accent";
  const {accent, toolPendingBg} = theme.colors;
  const base = terminalBackground(theme["resolvedColors"]) ?? toolPendingBg;
  const bg = mixColors(base, accent, 0.05, "srgb");
  const style = (text: string) => theme.style(text, {fg, bg, bold: true});

  // Pi suppresses the fake caret only when it immediately follows CURSOR_MARKER.
  if (active && !selected) {
    return (
      renderFakeCursor(style(stop.text.slice(0, 1))) + style(stop.text.slice(1))
    );
  }

  const chip = style(stop.text);
  // Keep the whole chip selected even when Pi hides the fake cursor for hardware cursors.
  return (active && selected) || stop.match ? theme.inverse(chip) : chip;
}

export class Layout {
  private readonly rows: Stop[][] = [];

  constructor(
    readonly draft: Draft,
    width: number,
    icons = ICONS.unicode,
    match?: Range,
  ) {
    const limit = Math.max(1, width - 1);
    const row: Stop[] = [];
    let column = 0;
    let wordStart = 0;
    let labelOffset = 0;

    const wrap = (at = row.length) => {
      const shift = row[at]?.column ?? column;
      this.rows.push(row.splice(0, at));
      for (const item of row) item.column -= shift;
      column -= shift;
      wordStart = 0;
    };

    // Only hard lines have an end stop. A soft boundary belongs to the next row.
    const finish = (offset: number) => {
      if (column === width && column > 0) wrap();
      row.push({offset, column, text: "", source: offset + labelOffset});
      wrap();
    };

    const append = (
      offset: number,
      text: string,
      cells: number,
      sourceLength: number,
      chip?: Chip["type"],
    ) => {
      const boundary = chip !== undefined || /^\s/u.test(text);
      if (column + cells > limit && !boundary && wordStart > 0) wrap(wordStart);
      // A separator can use the cursor cell instead of indenting the next row.
      if (column + cells > (text === " " ? width : limit)) wrap();

      const source = offset + labelOffset;
      const stop: Stop = {offset, column, text, chip, source};
      if (match) {
        stop.match = source < match.end && source + sourceLength > match.start;
      }

      row.push(stop);
      column += cells;
      if (boundary) wordStart = row.length;
    };

    for (const {part, start, text, number, label} of numbered(draft, icons)) {
      if (typeof part !== "string") {
        const display = fitLabel(label ?? text, part, number, limit, icons);
        append(start, display, visibleWidth(display), text.length, part.type);
        labelOffset += text.length - 1;
        continue;
      }

      for (const {segment, index} of graphemes.segment(part)) {
        const offset = start + index;
        if (segment.endsWith("\n")) {
          finish(offset);
          continue;
        }

        const glyph =
          segment === "\t"
            ? " ".repeat(Math.min(4, limit))
            : replaceControlCharacters(segment);
        const cells = visibleWidth(glyph);
        if (cells === 0 || cells > limit) {
          append(offset, "�", 1, segment.length);
        } else {
          append(offset, glyph, cells, segment.length);
        }
      }
    }

    finish(size(draft));
  }

  labelOffset(row: number) {
    return this.rows[row]?.[0]?.source;
  }

  labelRow(offset: number) {
    return Math.max(
      0,
      this.rows.findLastIndex((line) => line[0]!.source <= offset),
    );
  }

  get height() {
    return this.rows.length;
  }

  get matchRow() {
    return this.rows.findIndex((line) => line.some((stop) => stop.match));
  }

  position(cursor: number) {
    const row = Math.max(
      0,
      this.rows.findLastIndex((line) => line[0]!.offset <= cursor),
    );
    const stop = this.rows[row]!.findLast((item) => item.offset <= cursor);
    return {row, column: stop?.column ?? 0};
  }

  offset(row: number, column: number) {
    const line = this.rows[Math.max(0, Math.min(row, this.height - 1))]!;
    return (line.findLast((stop) => stop.column <= column) ?? line[0]!).offset;
  }

  /** A drag selects whole graphemes and chips, not their displayed cells. */
  cell(row: number, column: number): Range {
    const line = this.rows[row]!;
    const index = line.findLastIndex((stop) => stop.column <= column);
    if (index < 0) return {start: line[0]!.offset, end: line[0]!.offset};
    const stop = line[index]!;

    const start = stop.offset;
    const end =
      line[index + 1]?.offset ?? this.rows[row + 1]?.[0]?.offset ?? start;

    if (!stop.text) return {start, end: start};
    // A soft wrap leaves unused cells after the last glyph, not more of it.
    if (
      index === line.length - 1 &&
      column >= stop.column + visibleWidth(stop.text)
    ) {
      return {start: end, end};
    }
    return {start, end};
  }

  render({theme, firstRow, count, caret, selection}: RenderOptions) {
    const start = Math.max(0, firstRow);
    return this.rows.slice(start, start + Math.max(0, count)).map((line) => {
      let result = "";
      for (const stop of line) {
        const marked =
          selection &&
          stop.offset >= selection.start &&
          stop.offset < selection.end;
        const active = !marked && stop.offset === caret?.offset;
        if (active && caret?.focused) result += CURSOR_MARKER;
        const text = paint(stop, active, caret?.selected ?? false, theme);
        result += marked ? theme.inverse(text) : text;
      }
      return result;
    });
  }
}
