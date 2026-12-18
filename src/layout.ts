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
  gap?: boolean;
};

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

function paint(stop: Stop, active: boolean, theme: Theme) {
  if (!stop.chip)
    return active ? renderFakeCursor(stop.text || " ") : stop.text;
  const color = stop.chip === "missing" ? "error" : "accent";
  const chip = theme.bg("selectedBg", theme.fg(color, theme.bold(stop.text)));
  // Keep the whole chip selected even when Pi hides the fake cursor for hardware cursors.
  return active ? theme.inverse(chip) : chip;
}

export class Layout {
  private readonly rows: Stop[][] = [];

  constructor(draft: Draft, width: number) {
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

    const append = (
      offset: number,
      text: string,
      cells: number,
      chip?: Chip["type"],
    ) => {
      const boundary = chip !== undefined || /^\s/u.test(text);
      if (column + cells > limit && !boundary && wordStart > 0) wrap(wordStart);
      // Adjacent chips share a single insertion point, not a space in the draft.
      const adjacent = Boolean(chip && row.at(-1)?.chip);
      if (column + cells + Number(adjacent) > limit) wrap();
      const gap = adjacent && column > 0;
      row.push({offset, column, text, chip, gap});
      column += cells + Number(gap);
      if (boundary) wordStart = row.length;
    };

    for (const {part, start, text, number} of numbered(draft)) {
      if (typeof part !== "string") {
        const label = fitLabel(text, part, number, limit);
        append(start, label, label.length, part.type);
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
    return (line.findLast((item) => item.column <= column) ?? line[0]!).offset;
  }

  render(
    cursor: number,
    focused: boolean,
    theme: Theme,
    firstRow: number,
    count: number,
  ) {
    const start = Math.max(0, firstRow);
    return this.rows.slice(start, start + Math.max(0, count)).map((line) => {
      let result = "";
      for (const stop of line) {
        const active = stop.offset === cursor;
        if (active && focused) result += CURSOR_MARKER;
        if (stop.gap) result += active ? renderFakeCursor(" ") : " ";
        result += paint(stop, active && !stop.gap, theme);
      }
      return result;
    });
  }
}
