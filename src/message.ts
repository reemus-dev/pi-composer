import {randomUUID} from "node:crypto";
import type {
  InputEvent,
  InputEventResult,
} from "@earendil-works/pi-coding-agent";
import {
  type Draft,
  join,
  numbered,
  type Part,
  type Picture,
  plain,
} from "./draft.js";
import {imagePath} from "./media.js";

const HEADER = "\n\nImage paths (Pi Composer):\n";
const NOTES =
  /(?:\n\n\[Image(?: omitted: [^\n]+| converted from [^\n]+|: original \d+x\d+, displayed at [^\n]+)\](?:\n\[Image[^\n]*\])*)$/u;
const IMAGE = /\[Image (\d+)\]/gu;
const RECEIPT = /\[composer:([a-f0-9-]{36})\]/u;

type Location = {path: string; occurrence: number};

function locations(text: string) {
  const boundary = text.lastIndexOf(HEADER);
  if (boundary < 0) return;
  const body = text.slice(0, boundary);
  if (!body.includes("[Image 1]")) return;
  const entries: Location[] = [];
  for (const line of text.slice(boundary + HEADER.length).split("\n")) {
    const match = /^Image (\d+)(?: \(occurrence (\d+)\))?: (.+)$/u.exec(line);
    if (!match?.[3] || Number(match[1]) !== entries.length + 1) return;
    entries.push({path: match[3], occurrence: Number(match[2] ?? 1)});
  }
  return {body, entries};
}

// Keep paths and coordinate mapping in the saved prompt and model context.
// Only hide them on Composer messages. Leave warnings and unfamiliar notes visible.
export function visiblePrompt(text: string) {
  if (!text.includes(HEADER)) return text;
  const note = NOTES.exec(text)?.[0];
  const footer = locations(note ? text.slice(0, -note.length) : text);
  if (!footer) return text;
  const warnings = note
    ?.trim()
    .split("\n")
    .filter(
      (line) =>
        !/^\[Image: original \d+x\d+, displayed at \d+x\d+\. Multiply coordinates by \d+\.\d+ to map to original image\.\]$/u.test(
          line,
        ),
    );
  return warnings && warnings.length > 0
    ? `${footer.body}\n\n${warnings.join("\n")}`
    : footer.body;
}

// An old Pi message has pixels but no proof that any label in its text was
// an attachment. Preserve that text and append the images rather than guess.
function legacy(body: string, images: readonly Picture[], missing: number) {
  const result: Part[] = [body];
  for (let i = 0; i < images.length + missing; i++) {
    const image = images[i];
    if (i > 0) result.push(" ");
    else if (body) result.push("\n\n");
    result.push(image?.data ? image : {type: "missing"});
  }
  return join(result);
}

export function recorded(text: string, images: readonly Picture[]): Draft {
  const note = NOTES.exec(text)?.[0];
  const clean = note ? text.slice(0, -note.length) : text;
  const footer = locations(clean);
  if (!footer) {
    const missing = note?.match(/\[Image omitted:/gu)?.length ?? 0;
    return legacy(images.length > 0 || missing ? clean : text, images, missing);
  }
  const {body, entries} = footer;
  const complete =
    entries.length === images.length && !note?.includes("[Image omitted:");
  const result: Part[] = [];
  const occurrences = new Map<number, number>();
  let at = 0;
  let used = 0;
  for (const match of body.matchAll(IMAGE)) {
    const id = Number(match[1]);
    const count = (occurrences.get(id) ?? 0) + 1;
    occurrences.set(id, count);
    const entry = entries[id - 1];
    if (!entry || count !== entry.occurrence || id !== used + 1) continue;
    result.push(body.slice(at, match.index));
    const image = images[id - 1];
    result.push(
      complete && image?.data
        ? {...image, path: entry.path}
        : {type: "missing"},
    );
    used++;
    at = match.index + match[0].length;
  }
  result.push(body.slice(at));
  for (; used < entries.length; used++) result.push(" ", {type: "missing"});
  return join(result);
}

function withPaths(draft: Draft, paths: string[]) {
  const body = plain(draft, true).trim();
  const before = new Map<number, number>();
  const lines: string[] = [];
  for (const {part, text, number} of numbered(draft)) {
    if (typeof part !== "string" && part.type === "image") {
      const preceding = before.get(number) ?? 0;
      const which = preceding ? ` (occurrence ${preceding + 1})` : "";
      lines.push(`Image ${number}${which}: ${paths[number - 1]}`);
    } else {
      const literal =
        typeof part === "string" || part.type !== "paste" ? text : part.text;
      for (const match of literal.matchAll(IMAGE)) {
        const id = Number(match[1]);
        before.set(id, (before.get(id) ?? 0) + 1);
      }
    }
  }
  return body + HEADER + lines.join("\n");
}

type Pending = {
  raw: string;
  text: string;
  draft: Draft;
  images: Picture[];
  attached: boolean;
};

function packetOffsets(text: string, packet: string) {
  const offsets: number[] = [];
  let at = text.indexOf(packet);
  while (at >= 0) {
    const end = at + packet.length;
    if (
      (at === 0 || text.slice(at - 2, at) === "\n\n") &&
      (end === text.length || text.startsWith("\n\n", end))
    )
      offsets.push(at);
    at = text.indexOf(packet, at + 1);
  }
  return offsets;
}

// Pi may hold raw text before input (compaction), or the transformed text
// afterwards (streaming). The one-use receipt never reaches the transcript.
export class Submissions {
  private readonly pending = new Map<string, Pending>();

  async prepare(draft: Draft) {
    const images = draft.filter(
      (p): p is Picture => typeof p !== "string" && p.type === "image",
    );
    const paths = await Promise.all(images.map(imagePath));
    for (const [i, path] of paths.entries()) {
      if (/\p{Cc}/u.test(path))
        throw new Error("An image path contains a control character.");
      const image = images[i];
      if (!image) continue;
      // An earlier submission may still refer to this file's previous contents.
      for (const other of this.pending.values()) {
        if (
          other.images.some((p) => p.path === path && p.data !== image.data)
        ) {
          paths[i] = await imagePath({...image, path: undefined});
          break;
        }
      }
    }
    const text = withPaths(draft, paths);
    const id = randomUUID();
    const raw = `${text}\n\n[composer:${id}]`;
    this.pending.set(id, {text, raw, draft, images, attached: false});
    return raw;
  }

  input(
    event: InputEvent,
  ): InputEventResult | {action: "restore"; draft: Draft} | undefined {
    if (event.source !== "interactive") return;
    const id = RECEIPT.exec(
      event.text.slice(event.text.lastIndexOf("[composer:")),
    )?.[1];
    if (!id) return;
    const item = this.pending.get(id);
    if (!item) return;
    if (item.attached) return {action: "handled"};
    if (item.raw !== event.text) {
      this.pending.delete(id);
      return {action: "restore", draft: item.draft};
    }
    item.attached = true;
    return {
      action: "transform",
      text: item.text,
      images: [
        ...item.images.map(({type, data, mimeType}) => ({
          type,
          data,
          mimeType,
        })),
        ...(event.images ?? []),
      ],
    };
  }

  delivered(text: string, count: number) {
    const note = NOTES.exec(text)?.[0];
    const omitted = note?.includes("[Image omitted:") ?? false;
    // A plain-text message can quote an entire queued submission.
    if (!count && !omitted) return;
    const clean = note ? text.slice(0, -note.length) : text;
    for (const [id, item] of this.pending) {
      if (!item.attached || item.text !== clean) continue;
      this.pending.delete(id);
      return {
        draft: item.draft,
        omitted: omitted || count < item.images.length,
      };
    }
  }

  // Match the complete generated submission, never split a prompt on a
  // blank line. The order in the returned string is Pi's, not send order.
  retrieve(text: string, current: Draft): Draft {
    const tail = plain(current, true);
    const hasTail = tail.trim() !== "" && text.endsWith(`\n\n${tail}`);
    const queued = hasTail ? text.slice(0, -tail.length - 2) : text;
    const packets = Map.groupBy([...this.pending], ([, item]) =>
      item.attached ? item.text : item.raw,
    );
    const spans: {start: number; end: number; draft: Draft}[] = [];
    for (const [packet, items] of packets) {
      const offsets = packetOffsets(queued, packet);
      if (offsets.length === 0) continue;
      const ambiguous = offsets.length > items.length;
      for (const [i, start] of offsets.entries()) {
        const item = items[i];
        if (item) this.pending.delete(item[0]);
        // A quotation and a real submission can have identical text. Keep
        // the words and require review instead of attaching to either by order.
        const draft: Draft =
          ambiguous || !item ? [packet, " ", {type: "missing"}] : item[1].draft;
        spans.push({start, end: start + packet.length, draft});
      }
    }
    const result: Part[] = [];
    let at = 0;
    for (const span of spans.toSorted(
      (a, b) => a.start - b.start || b.end - a.end,
    )) {
      if (span.start < at) continue;
      result.push(queued.slice(at, span.start), ...span.draft);
      at = span.end;
    }
    result.push(queued.slice(at));
    return join(result, hasTail ? ["\n\n", ...current] : []);
  }
}
