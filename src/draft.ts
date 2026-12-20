import {ICONS} from "./icons.js";

export type Picture = {
  readonly type: "image";
  readonly data: string;
  readonly mimeType: string;
  readonly path?: string;
};

export type Chip =
  | Picture
  | {readonly type: "missing"}
  | {readonly type: "paste"; readonly text: string};

export type Part = string | Chip;
export type Draft = readonly Part[];

export type Snapshot = {
  readonly draft: Draft;
  readonly cursor: number;
  /** Moving onto a chip selects it. Typing before it leaves an insertion point. */
  readonly selected?: boolean;
};

/**
 * Counts UTF-16 units in text and one position per chip, so a chip's changing
 * display width never moves a cursor or changes the object it edits.
 */
export function size(draft: Draft) {
  return draft.reduce(
    (n, part) => n + (typeof part === "string" ? part.length : 1),
    0,
  );
}

export function slice(draft: Draft, start: number, end = Infinity): Draft {
  let at = 0;
  const result: Part[] = [];
  for (const part of draft) {
    const next = at + (typeof part === "string" ? part.length : 1);
    if (at >= end) break;
    if (next > start) {
      if (typeof part === "string") {
        const text = part.slice(Math.max(0, start - at), end - at);
        if (text) result.push(text);
      } else {
        result.push(part);
      }
    }
    at = next;
  }
  return result;
}

export function join(...drafts: Draft[]): Draft {
  const result: Part[] = [];
  for (const draft of drafts) {
    for (const part of draft) {
      if (part === "") continue;
      const previous = result.at(-1);
      if (typeof part === "string" && typeof previous === "string") {
        result[result.length - 1] = previous + part;
      } else {
        result.push(part);
      }
    }
  }
  return result;
}

export function replace(
  draft: Draft,
  start: number,
  end: number,
  insert: Draft,
): Snapshot {
  return {
    draft: join(slice(draft, 0, start), insert, slice(draft, end)),
    cursor: start + size(insert),
  };
}

export function longPaste(text: string) {
  return text.length > 1000 || text.split("\n").length > 10;
}

/**
 * Numbers chips in reading order. `text` is the plain label and `label`, where
 * there is one, the shorter form on screen.
 */
export function numbered(draft: Draft, icons = ICONS.unicode) {
  const images = new Map<string, number>();
  let next = 1;
  let paste = 0;
  let offset = 0;

  return draft.map((part) => {
    const start = offset;
    offset += typeof part === "string" ? part.length : 1;

    if (typeof part === "string") return {part, start, text: part, number: 0};

    if (part.type === "paste") {
      const lines = part.text.split("\n").length;
      const count = lines > 10 ? `${lines} lines` : `${part.text.length} chars`;
      const number = ++paste;
      const text = `[paste #${number} ${lines > 10 ? "+" : ""}${count}]`;
      return {part, start, text, number, label: `[${icons.paste} +${count}]`};
    }

    if (part.type === "missing") {
      const number = next++;
      return {part, start, text: `[missing image ${number}]`, number};
    }

    const number = images.get(part.data) ?? next++;
    images.set(part.data, number);
    return {
      part,
      start,
      text: `[Image ${number}]`,
      number,
      label: `[${icons.image} ${number}]`,
    };
  });
}

/** Returns the draft as text, with collapsed pastes as labels or in full. */
export function plain(draft: Draft, pastes: "labels" | "expanded" = "labels") {
  return numbered(draft)
    .map(({part, text}) =>
      pastes === "expanded" && typeof part !== "string" && part.type === "paste"
        ? part.text
        : text,
    )
    .join("");
}
