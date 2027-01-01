import {AsyncLocalStorage} from "node:async_hooks";
import {isDeepStrictEqual} from "node:util";
import {
  type Chip,
  collapsedPaste,
  type Draft,
  expandPastes,
  join,
  numbered,
  type Part,
  type Paste,
  type Picture,
  plain,
  size,
  type Snapshot,
} from "./draft.js";
import {imagePath, snapshotPath} from "./image-storage.js";
import {type Candidate, candidates, copies, MAX_IMAGE_BYTES} from "./media.js";
import {clean, safeText} from "./text.js";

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

// ─── Attachment choices ───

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

/**
 * Gives each distinct path one checklist row and loads its pixels once, even
 * when the same path appears in multiple pastes.
 */
function choices(
  paths: Candidate[],
  build: (selected: ReadonlyMap<string, Picture>) => Draft,
) {
  const items = [...new Map(paths.map((item) => [item.path, item])).values()];

  return {
    items,
    literal: () => build(new Map()),
    async apply(selected: ReadonlySet<number>) {
      const chosen = items.filter((_, index) => selected.has(index));
      if (chosen.reduce((sum, item) => sum + item.size, 0) > MAX_IMAGE_BYTES) {
        throw new RangeError("Select fewer images (50 MiB maximum).");
      }

      const pictures = new Map<string, Picture>();
      for (const item of chosen) pictures.set(item.path, await item.load());
      return build(pictures);
    },
  };
}

function references(
  paths: Candidate[],
  selected: ReadonlyMap<string, Picture>,
) {
  return paths.flatMap(({start, end, path}) => {
    const part = selected.get(path);
    return part ? [{start, end, part}] : [];
  });
}

export type Choices = ReturnType<typeof choices>;

export async function reviewDraft(draft: Draft, cwd: string) {
  const paths = new Map<string, Candidate[]>();
  for (const part of expandPastes(draft)) {
    if (typeof part === "string" && part.includes(".") && !paths.has(part)) {
      paths.set(part, await candidates(part, cwd));
    }
  }

  return choices([...paths.values()].flat(), (selected) => {
    const parts: Part[] = [];
    for (const part of draft) {
      let changed = false;
      const edited = expandPastes([part]).flatMap<Part>((piece) => {
        if (typeof piece !== "string") return piece;
        const spans = references(paths.get(piece) ?? [], selected);
        if (spans.length === 0) return piece;
        changed = true;
        return substitute(piece, spans);
      });
      if (!changed) {
        parts.push(part);
        continue;
      }

      // Keep long fragments on either side of an attachment collapsed.
      for (const piece of edited) {
        parts.push(
          typeof part !== "string" && typeof piece === "string"
            ? (collapsedPaste(piece) ?? piece)
            : piece,
        );
      }
    }
    return join(parts);
  });
}

// Pi clears these commands after awaiting them. Composer already cleared
// the input at dispatch. A later clear could erase the next returned draft.
export class SubmitHandler {
  private readonly delayedClear = new AsyncLocalStorage<boolean>();

  clearingCommand() {
    return this.delayedClear.getStore() === true;
  }

  // Pi types the handlers as void. Preserve their actual promises and let
  // synchronous failures reach the caller before it acknowledges dispatch.
  invoke(action: () => void | Promise<void>, command?: string) {
    if (
      command &&
      /^\/(?:copy$|share$|(?:export|import)(?: |$))/u.test(command)
    ) {
      return this.delayedClear.run(true, () => Promise.resolve(action()));
    }
    return Promise.resolve(action());
  }
}

// ─── Live external editing ───

export function liveEdit(
  {draft, cursor, selected}: Snapshot,
  editor: {
    valid: () => boolean;
    finish: (snapshot?: Snapshot) => void;
    submit: (
      draft: Draft,
      follow: boolean,
      ready: () => boolean,
    ) => void | Promise<void>;
  },
) {
  const {valid} = editor;
  // Live editors accept text-only paste chips. Expose mixed pastes as their
  // editable parts, counting their expanded width before the cursor.
  let offset = 0;
  let position = cursor;
  let selection = selected;
  const parts = draft.flatMap<Part>((part) => {
    const start = offset;
    offset += typeof part === "string" ? part.length : 1;
    if (typeof part === "string" || part.type !== "paste" || !part.content) {
      return part;
    }
    if (start < cursor) position += size(part.content) - 1;
    if (start === cursor) selection = false;
    return part.content;
  });
  const original: Snapshot = {
    draft: join(parts),
    cursor: position,
    ...(selection ? {selected: true} : {}),
  };
  let submitting = false;

  return {
    original,
    valid,
    finish(snapshot?: Snapshot) {
      if (!valid()) {
        editor.finish();
        return false;
      }
      editor.finish(
        snapshot && !isDeepStrictEqual(snapshot.draft, original.draft)
          ? snapshot
          : undefined,
      );
      return true;
    },
    async submit(snapshot: Snapshot, follow: boolean, ready: () => boolean) {
      if (!valid()) return "External edit ended.";
      if (submitting) return "Already submitting.";
      submitting = true;
      try {
        if (!ready() || !valid()) return "External edit not ready.";
        await editor.submit(snapshot.draft, follow, () => ready() && valid());
        return null;
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      } finally {
        submitting = false;
      }
    },
  };
}

// ─── External editor ───

function unchangedPastes(
  pastes: Map<Paste, string>,
  before: string,
  after: string,
) {
  const spans: Span[] = [];
  for (const [part, text] of pastes) {
    const start = after.indexOf(text);
    if (
      start < 0 ||
      start !== after.lastIndexOf(text) ||
      before.indexOf(text) !== before.lastIndexOf(text)
    ) {
      continue;
    }
    spans.push({start, end: start + text.length, part});
  }
  return spans;
}

/**
 * Masks existing links and unchanged collapsed pastes to skip file reads inside
 * them. UTF-16 offsets stay intact, so checklist choices apply to the original
 * text.
 */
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

type References = Map<string, Map<string, Chip>>;

/**
 * Matches Composer's own Markdown links, including destinations without angle
 * brackets.
 *
 * A changed destination is a new path to review, never proof of identity.
 */
function links(value: string, refs: References) {
  const fixed: Span[] = [];
  const changed: number[] = [];
  const link =
    /(!\[(?:Image|missing image) \d+(?: attached)*\])\((?:<([^>\n]*)>|([^()\n]*))\)/gu;
  let text = "";
  let at = 0;

  for (const match of value.matchAll(link)) {
    const known = refs.get(match[1]!);
    const path = match[2] ?? match[3] ?? "";
    if (!known || /^(?:[a-z][\w+.-]*:|\/\/|#)/iu.test(path)) continue;

    text += value.slice(at, match.index);
    const part = known.get(path);
    if (part) {
      fixed.push({
        start: text.length,
        end: text.length + match[0].length,
        part,
      });
      text += match[0];
    } else {
      changed.push(text.length);
      text += path;
    }
    at = match.index + match[0].length;
  }

  return {text: text + value.slice(at), fixed, changed};
}

/**
 * Pi edits Markdown. A link distinguishes the captured image from a literal
 * path, even if the file changes while the editor is open.
 */
export async function externalEdit(draft: Draft) {
  const refs: References = new Map();
  const literal = plain(draft, "expanded");
  const labels = new Map<string, string>();
  const markdown = new Map<Chip, string>();
  for (const {part, number, text: label} of numbered(expandPastes(draft))) {
    if (typeof part !== "string") {
      const key = `${number}:${part.type === "image" ? (part.path ?? "") : ""}`;
      let ref = labels.get(key);
      if (!ref) {
        let path = part.type === "image" ? await imagePath(part) : "";
        if (part.type === "image" && /[<>\p{Cc}]/u.test(path)) {
          path = await snapshotPath(part);
        }

        let name = `!${label}`;
        while (literal.includes(name)) name = name.replace("]", " attached]");

        const known = refs.get(name) ?? new Map<string, Chip>();
        known.set(path, part);
        refs.set(name, known);

        ref = `${name}(<${path}>)`;
        labels.set(key, ref);
      }
      markdown.set(part, ref);
    }
  }

  const pastes = new Map<Paste, string>();
  let text = "";
  for (const part of draft) {
    const block = expandPastes([part])
      .map((piece) => (typeof piece === "string" ? piece : markdown.get(piece)))
      .join("");
    if (typeof part !== "string" && part.type === "paste") {
      pastes.set(part, block);
    }
    text += block;
  }

  return {
    // Pi strips one terminal newline, including on quit without saving.
    text: text + "\n",
    async read(result: string, cwd: string) {
      if (text === result) return;
      const {text: value, fixed, changed} = links(safeText(result), refs);
      fixed.unshift(...unchangedPastes(pastes, text, value));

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

      return choices(added, (selected) =>
        substitute(value, [...fixed, ...references(added, selected)]),
      );
    },
  };
}
