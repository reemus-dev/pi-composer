import {
  type Chip,
  type Draft,
  join,
  numbered,
  type Part,
  plain,
} from "./draft.js";
import {type Candidate, candidates, copies} from "./media.js";
import {imagePath, snapshotPath} from "./paths.js";
import {clean} from "./text.js";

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

type Span = {start: number; end: number; part: Chip};

function substitute(text: string, spans: Span[]) {
  const parts: Part[] = [];
  let at = 0;
  for (const {start, end, part} of spans.toSorted(
    (a, b) => a.start - b.start,
  )) {
    if (start < at) continue;
    parts.push(text.slice(at, start), part);
    at = end;
  }
  return join(parts, [text.slice(at)]);
}

// A repeated path has one checklist row. Different paths are separate choices
// even if they happen to contain identical pixels.
export function choices(text: string, paths: Candidate[], fixed: Span[] = []) {
  const groups = Map.groupBy(paths, ({path}) => path);
  const items = [...groups.values()].map(([item]) => item!);
  return {
    items,
    apply(selected: ReadonlySet<number>) {
      const spans = [...fixed];
      for (const [index, item] of items.entries()) {
        if (!selected.has(index)) continue;
        for (const {start, end} of groups.get(item.path)!) {
          spans.push({start, end, part: item.picture});
        }
      }
      return substitute(text, spans);
    },
  };
}

function unchangedPastes(draft: Draft, before: string, after: string) {
  const spans: Span[] = [];
  for (const part of draft) {
    if (typeof part === "string" || part.type !== "paste") continue;
    const start = after.indexOf(part.text);
    if (
      start < 0 ||
      start !== after.lastIndexOf(part.text) ||
      before.indexOf(part.text) !== before.lastIndexOf(part.text)
    ) {
      continue;
    }
    spans.push({start, end: start + part.text.length, part});
  }
  return spans;
}

// Skip file reads inside existing links and unchanged collapsed pastes. Keep
// UTF-16 offsets intact so checklist choices apply to the original text.
function outside(text: string, spans: Span[]) {
  let masked = "";
  let at = 0;
  for (const {start, end} of spans.toSorted((a, b) => a.start - b.start)) {
    if (start < at) continue;
    masked += text.slice(at, start) + "\n".repeat(end - start);
    at = end;
  }
  return masked + text.slice(at);
}

type Reference = {part: Chip; path: string};

// Match our own Markdown links, including destinations without angle brackets.
// A changed destination is a new path to review, never proof of identity.
function links(value: string, refs: Map<string, Reference>) {
  const fixed: Span[] = [];
  const changed: number[] = [];
  const link =
    /(!\[(?:Image|missing image) \d+(?: attached)*\])(?:\((?:<([^>\n]*)>|([^()\n]*))\))?/gu;
  let text = "";
  let at = 0;
  for (const match of value.matchAll(link)) {
    const ref = refs.get(match[1]!);
    if (!ref) continue;
    text += value.slice(at, match.index);
    const path = match[2] ?? match[3];
    if (path === ref.path) {
      fixed.push({
        start: text.length,
        end: text.length + match[0].length,
        part: ref.part,
      });
      text += match[0];
    } else {
      changed.push(text.length);
      text += path ?? "";
    }
    at = match.index + match[0].length;
  }
  return {text: text + value.slice(at), fixed, changed};
}

// Pi edits Markdown. A link distinguishes the captured image from a literal
// path, even if the file changes while the editor is open.
export async function externalEdit(draft: Draft) {
  const refs = new Map<string, Reference>();
  const literal = plain(draft, true);
  const labels = new Map<number, string>();
  let text = "";
  for (const {part, number, text: label} of numbered(draft)) {
    if (typeof part === "string") text += part;
    else if (part.type === "paste") text += part.text;
    else {
      let ref = labels.get(number);
      if (!ref) {
        let path = part.type === "image" ? await imagePath(part) : "";
        if (part.type === "image" && /[<>\p{Cc}]/u.test(path)) {
          path = await snapshotPath(part);
        }
        let name = `!${label}`;
        while (literal.includes(name)) name = name.replace("]", " attached]");
        refs.set(name, {path, part});
        ref = `${name}(<${path}>)`;
        labels.set(number, ref);
      }
      text += ref;
    }
  }
  return {
    // Pi strips one terminal newline, including on quit without saving.
    text: text + "\n",
    async read(result: string, cwd: string) {
      if (text === result) return;
      const {text: value, fixed, changed} = links(clean(result), refs);
      fixed.push(...unchangedPastes(draft, text, value));
      const original = value.indexOf(text);
      const addedPath = ({start, end}: {start: number; end: number}) => {
        if (changed.includes(start)) return true;
        if (original >= 0) {
          return start < original || end > original + text.length;
        }
        return !literal.includes(value.slice(start, end));
      };
      for await (const copy of copies(outside(value, fixed))) {
        if (addedPath(copy)) fixed.push(copy);
      }
      const added = (await candidates(outside(value, fixed), cwd)).filter(
        addedPath,
      );
      for (const start of changed) {
        if (![...fixed, ...added].some((item) => item.start === start)) {
          fixed.push({start, end: start, part: {type: "missing"}});
        }
      }
      return choices(value, added, fixed);
    },
  };
}
