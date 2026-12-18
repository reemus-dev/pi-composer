import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  CURSOR_MARKER,
  renderFakeCursor,
  replaceControlCharacters,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {type Chip, type Draft, numbered, size} from "./draft.js";

const graphemes = new Intl.Segmenter();

type Stop = {
  offset: number;
  column: number;
  text: string;
  chip?: Chip["type"];
  match?: boolean;
};

export type Range = {start: number; end: number};

// Draft labels are ASCII. Keep the number and, in particular, missing status.
function fitLabel(label: string, chip: Chip, number: number, width: number) {
  if (label.length <= width) return label;
  const name = chip.type === "image" ? "Image" : chip.type;
  const short = `${name} ${number}`;
  if (short.length + 2 <= width) return `[${short}]`;
  if (short.length <= width) return short;
  const prefix = chip.type === "missing" ? "!" : name[0];
  return `${prefix}${number}`.slice(0, width);
}

function paint(stop: Stop, active: boolean, selected: boolean, theme: Theme) {
  if (!stop.chip) {
    if (active) return renderFakeCursor(stop.text || " ");
    return stop.match ? theme.bold(theme.fg("accent", stop.text)) : stop.text;
  }
  const color = stop.chip === "missing" ? "error" : "accent";
  const text =
    active && !selected
      ? renderFakeCursor(stop.text.slice(0, 1)) + stop.text.slice(1)
      : stop.text;
  const chip = theme.bg("selectedBg", theme.fg(color, theme.bold(text)));
  // Keep the whole chip selected even when Pi hides the fake cursor for hardware cursors.
  return (active && selected) || stop.match ? theme.inverse(chip) : chip;
}

export class Layout {
  private readonly rows: Stop[][] = [];
  readonly structured: boolean;

  constructor(
    readonly draft: Draft,
    width: number,
    match?: Range,
  ) {
    this.structured = draft.some((part) => typeof part !== "string");
    const limit = Math.max(1, width - 1);
    const row: Stop[] = [];
    let column = 0;
    let wordStart = 0;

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
      row.push({offset, column, text: ""});
      wrap();
    };

    let labelOffset = 0;
    const append = (
      offset: number,
      text: string,
      cells: number,
      chip?: Chip["type"],
    ) => {
      const boundary = chip !== undefined || /^\s/u.test(text);
      if (column + cells > limit && !boundary && wordStart > 0) wrap(wordStart);
      if (column + cells > limit) wrap();
      const stop: Stop = {offset, column, text, chip};
      if (match) {
        const from = offset + labelOffset;
        stop.match = from < match.end && from + text.length > match.start;
      }
      row.push(stop);
      column += cells;
      if (boundary) wordStart = row.length;
    };

    for (const {part, start, text, number} of numbered(draft)) {
      if (typeof part !== "string") {
        const label = fitLabel(text, part, number, limit);
        append(start, label, label.length, part.type);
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
            ? " ".repeat(Math.min(3, limit))
            : replaceControlCharacters(segment);
        const cells = visibleWidth(glyph);
        if (cells === 0 || cells > limit) append(offset, "�", 1);
        else append(offset, glyph, cells);
      }
    }
    finish(size(draft));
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
    return this.cell(Math.max(0, Math.min(row, this.height - 1)), column).start;
  }

  // A drag selects whole graphemes and chips, not their displayed cells.
  cell(row: number, column: number): Range {
    const line = this.rows[row]!;
    const index = Math.max(
      0,
      line.findLastIndex((stop) => stop.column <= column),
    );
    const stop = line[index]!;
    const start = stop.offset;
    const end =
      line[index + 1]?.offset ?? this.rows[row + 1]?.[0]?.offset ?? start;
    return {start, end: stop.text ? end : start};
  }

  render(
    cursor: number,
    selected: boolean,
    focused: boolean,
    theme: Theme,
    firstRow: number,
    count: number,
    selection?: Range,
  ) {
    const start = Math.max(0, firstRow);
    return this.rows.slice(start, start + Math.max(0, count)).map((line) => {
      let result = "";
      for (const stop of line) {
        const marked =
          selection &&
          stop.offset >= selection.start &&
          stop.offset < selection.end;
        const active = !marked && stop.offset === cursor;
        if (active && focused) result += CURSOR_MARKER;
        const text = paint(stop, active, selected, theme);
        result += marked ? theme.inverse(text) : text;
      }
      return result;
    });
  }
}
