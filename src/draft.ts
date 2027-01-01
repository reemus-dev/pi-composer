import {ICONS} from "./icons.js";

export type Picture = {
  readonly type: "image";
  readonly data: string;
  readonly mimeType: string;
  readonly path?: string;
};

export type Paste = {
  readonly type: "paste";
  /** Match a repeat against the original clipboard text. */
  readonly text: string;
  /** Captured at paste time. Never resolve the paths in `text` again. */
  readonly content?: readonly (string | Picture)[];
};

export type Chip = Picture | {readonly type: "missing"} | Paste;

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

function pasteSize({text, content}: Paste) {
  const prose = content
    ? content.filter((part) => typeof part === "string").join("")
    : text;
  const lines = prose.split("\n").length;
  const showLines = lines > (content ? 20 : 10);
  return {
    collapse:
      (showLines || prose.length > 1000) && (!content || prose.trim() !== ""),
    showLines,
    count: showLines ? `${lines} lines` : `${prose.length} chars`,
  };
}

export function collapsedPaste(
  text: string,
  content?: Draft,
): Paste | undefined {
  if (
    content &&
    !content.every(
      (part): part is string | Picture =>
        typeof part === "string" || part.type === "image",
    )
  ) {
    return;
  }
  const paste: Paste = content
    ? {type: "paste", text, content}
    : {type: "paste", text};
  return pasteSize(paste).collapse ? paste : undefined;
}

export function expandPastes(draft: Draft) {
  return draft.flatMap<Exclude<Part, Paste>>((part) =>
    typeof part !== "string" && part.type === "paste"
      ? (part.content ?? part.text)
      : part,
  );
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

  function imageNumber(picture: Picture) {
    const number = images.get(picture.data) ?? next++;
    images.set(picture.data, number);
    return number;
  }

  return draft.map((part) => {
    const start = offset;
    offset += typeof part === "string" ? part.length : 1;

    if (typeof part === "string") return {part, start, text: part, number: 0};

    if (part.type === "paste") {
      const {count, showLines} = pasteSize(part);
      let summary = count;
      if (part.content) {
        const ids = new Set<number>();
        for (const piece of part.content) {
          if (typeof piece !== "string") ids.add(imageNumber(piece));
        }
        summary += ` · ${ids.size} ${ids.size === 1 ? "image" : "images"}`;
      }
      const number = ++paste;
      const text = `[paste #${number} ${showLines ? "+" : ""}${summary}]`;
      const label = `[${icons.paste} +${summary}]`;
      return {part, start, text, number, label};
    }

    if (part.type === "missing") {
      const number = next++;
      return {part, start, text: `[missing image ${number}]`, number};
    }

    const number = imageNumber(part);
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
  return numbered(pastes === "expanded" ? expandPastes(draft) : draft)
    .map(({text}) => text)
    .join("");
}
