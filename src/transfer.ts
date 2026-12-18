import {randomUUID} from "node:crypto";
import {stripTerminalSequences} from "@earendil-works/pi-tui";
import {type Chip, type Draft, join, numbered, type Part} from "./draft.js";

export function clean(text: string) {
  return stripTerminalSequences(text.replaceAll(/\r\n?/gu, "\n"))
    .replaceAll("	", "    ")
    .replaceAll(/[^\P{Cc}\n]/gu, "");
}

export function pasteText(text: string) {
  // Some terminals encode Ctrl+J and other pasted controls as CSI-u.
  return clean(
    // oxlint-disable-next-line no-control-regex -- ESC starts the terminal's CSI sequence.
    text.replaceAll(/\u001B\[(\d+);5u/gu, (encoded, value: string) => {
      const code = Number(value);
      if ((code >= 65 && code <= 90) || (code >= 97 && code <= 122)) {
        return String.fromCodePoint(code % 32);
      }
      return encoded;
    }),
  );
}

// Only the external editor sees these per-edit references. Moving a reference
// moves the attachment. Literal labels never become references.
export function externalEdit(draft: Draft) {
  const refs = new Map<string, Chip>();
  const text = numbered(draft)
    .map(({part, text: label}) => {
      if (typeof part === "string") return part;
      if (part.type === "paste") return part.text;
      const ref = `${label.slice(0, -1)}:${randomUUID().slice(0, 12)}]`;
      refs.set(ref, part);
      return ref;
    })
    .join("");
  return {
    text,
    read(result: string) {
      if (text === result) return draft;
      const parts: Part[] = [];
      let start = 0;
      for (const match of result.matchAll(
        /\[(?:Image|missing image) \d+:[a-f0-9-]{12}\]/gu,
      )) {
        const chip = refs.get(match[0]);
        parts.push(result.slice(start, match.index), chip ?? {type: "missing"});
        start = match.index + match[0].length;
      }
      return join(parts, [result.slice(start)]);
    },
  };
}
