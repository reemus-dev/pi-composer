import {randomUUID} from "node:crypto";
import {readFile} from "node:fs/promises";
import {join as pathJoin} from "node:path";
import {pathToFileURL} from "node:url";
import {
  type ExtensionAPI,
  getPackageDir,
  type InputEvent,
  type InputEventResult,
  parseSkillBlock,
  stripFrontmatter,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import {
  type Draft,
  join,
  numbered,
  type Part,
  type Picture,
  plain,
  slice,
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

// Hide only Composer's path list. Keep Pi's wording and leave warnings unstyled.
export function visiblePrompt(text: string, hasImages: boolean, theme?: Theme) {
  if (
    !text.includes(HEADER) ||
    (!hasImages && !text.includes("[Image omitted:"))
  ) {
    return text;
  }
  const note = NOTES.exec(text)?.[0];
  const footer = locations(note ? text.slice(0, -note.length) : text);
  if (!footer) return text;
  if (!note) return footer.body;
  return (
    footer.body +
    note.replaceAll(
      /^\[Image: original \d+x\d+, displayed at [^\n]+\]$/gmu,
      (line) => theme?.fg("muted", line) ?? line,
    )
  );
}

// Without reliable inline positions, keep the text and append the chips.
function appendImages(
  body: string,
  images: readonly Picture[],
  missing: number,
) {
  const result: Part[] = [body];
  for (let i = 0; i < images.length + missing; i++) {
    const image = images[i];
    if (i > 0) result.push(" ");
    else if (body) result.push("\n\n");
    result.push(image?.data ? image : {type: "missing"});
  }
  return join(result);
}

// pi-paster listed its nonconsecutive placeholder IDs in reading order.
// Only a complete, unambiguous mapping identifies the generated lines.
function paster(text: string, images: readonly Picture[]) {
  const header = "\n\nAttached image paths:\n";
  const at = text.lastIndexOf(header);
  if (at < 0) return;
  const lines = text.slice(at + header.length).split("\n");
  const body = text.slice(0, at);
  const labels = [...body.matchAll(/\[#image \d+\]/gu)];
  if (lines.length !== labels.length) return;
  const complete = labels.length === images.length;
  const parts: Part[] = [];
  let start = 0;
  for (const [i, label] of labels.entries()) {
    const prefix = `- ${label[0]}: `;
    const line = lines[i];
    const image = images[i];
    if (!line?.startsWith(prefix) || line.length === prefix.length) return;
    parts.push(
      body.slice(start, label.index),
      complete && image?.data
        ? {...image, path: line.slice(prefix.length)}
        : {type: "missing"},
    );
    start = label.index + label[0].length;
  }
  return join(parts, [body.slice(start)]);
}

function invocation(text: string) {
  const skill = parseSkillBlock(text);
  return skill
    ? `/skill:${skill.name} ${skill.userMessage ?? ""}`.trimEnd()
    : text;
}

export function recorded(text: string, images: readonly Picture[]): Draft {
  const note = NOTES.exec(text)?.[0];
  const missing = note?.match(/\[Image omitted:/gu)?.length ?? 0;
  if (images.length === 0 && !missing) return join([invocation(text)]);
  const clean = invocation(note ? text.slice(0, -note.length) : text);
  const footer = locations(clean);
  const known = missing ? [] : images;
  if (footer) return restore(footer.body, footer.entries, known);
  return paster(clean, known) ?? appendImages(clean, images, missing);
}

function restore(
  body: string,
  entries: Location[],
  images: readonly Picture[],
) {
  const complete = entries.length === images.length;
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

// Pi expands skills after input, keeping the entire argument intact. Templates
// split arguments on whitespace and can reorder or drop them. Only substitute a
// single whole-message slot, before numbering the chips and adding the paths.
async function promptDraft(
  draft: Draft,
  commands: ExtensionAPI["getCommands"],
) {
  const text = plain(draft, true).trimStart();
  if (text.startsWith("!")) {
    throw new Error("Shell commands cannot include images.");
  }
  const name = /^\/([^\s/]+)(?:\s|$)/u.exec(text)?.[1];
  if (!name) return draft;
  const available = commands();
  const command = available.find((entry) => entry.name === name);
  if (!command || command.source === "extension") {
    throw new Error("Send images with a message, skill or prompt template.");
  }
  const first = draft[0];
  const prefix =
    typeof first === "string" ? /^\s*\/\S+\s+/u.exec(first)?.[0] : undefined;
  if (!prefix) throw new Error("Put a space after the command name.");
  const args = slice(draft, prefix.length);
  if (command.source === "skill") return join([`/${name} `], args);
  const template = stripFrontmatter(
    await readFile(command.sourceInfo.path, "utf8"),
  );
  const slots = template.match(/\$(?:@|ARGUMENTS|\d+|\{)/gu);
  const slot = slots?.[0];
  if (slots?.length !== 1 || (slot !== "$@" && slot !== "$ARGUMENTS")) {
    throw new Error(
      "Images need a template with one $@ or $ARGUMENTS placeholder.",
    );
  }
  const at = template.indexOf(slot);
  const expanded = join([template.slice(0, at)], args, [
    template.slice(at + slot.length),
  ]);
  const next = /^\/(\S+)/u.exec(plain(expanded, true).trimStart())?.[1];
  if (
    next &&
    available.some(
      (entry) => entry.name === next && entry.source !== "extension",
    )
  ) {
    throw new Error("Nested prompts cannot include images.");
  }
  return expanded;
}

function hasExpander(value: unknown): value is {
  expandPromptTemplate: (
    text: string,
    templates: {name: string; content: string}[],
  ) => unknown;
} {
  return (
    typeof value === "object" &&
    value !== null &&
    "expandPromptTemplate" in value &&
    typeof value.expandPromptTemplate === "function"
  );
}

// Pi doesn't expose the expanded text of a queued template until delivery.
// Use its own parser for matching only. Never replace Pi's text-only submission.
async function expansion(text: string, commands: ExtensionAPI["getCommands"]) {
  const name = /^\/(\S+)/u.exec(text)?.[1];
  if (!name) return;
  const command = commands().find((c) => c.name === name);
  if (command?.source === "skill") {
    return text.replace(/^\/\S+ \s*/u, (prefix) => `${prefix.trimEnd()} `);
  }
  if (command?.source !== "prompt") return;
  const path = pathJoin(getPackageDir(), "dist/core/prompt-templates.js");
  const module: unknown = await import(pathToFileURL(path).href);
  if (!hasExpander(module)) return;
  const content = stripFrontmatter(
    await readFile(command.sourceInfo.path, "utf8"),
  );
  const expanded = module.expandPromptTemplate(text, [{name, content}]);
  return typeof expanded === "string" ? expanded : undefined;
}

type Pending = {
  raw: string;
  text: string;
  draft: Draft;
  images: Picture[];
  time?: number;
  followUp?: boolean;
};

function packetOffsets(text: string, packet: string) {
  const offsets: number[] = [];
  let at = text.indexOf(packet);
  while (at >= 0) {
    const end = at + packet.length;
    if (
      (at === 0 || text.slice(at - 2, at) === "\n\n") &&
      (end === text.length || text.startsWith("\n\n", end))
    ) {
      offsets.push(at);
    }
    at = text.indexOf(packet, at + 1);
  }
  return offsets;
}

function packetRanges(text: string, packet: string) {
  const ranges = packetOffsets(text, packet).map((start) => ({
    start,
    end: start + packet.length,
  }));
  const skill = /^\/skill:(\S+) /u.exec(packet);
  if (!skill) return ranges;
  const args = packet.slice(skill[0].length);
  for (const offset of packetOffsets(text, args)) {
    const start = text.lastIndexOf(`<skill name="${skill[1]}"`, offset);
    const end = offset + args.length;
    if (start >= 0 && invocation(text.slice(start, end)) === packet) {
      ranges.push({start, end});
    }
  }
  return ranges;
}

// Pi may hold raw text before input (compaction), or the transformed text
// afterwards (streaming). The one-use receipt never reaches the transcript.
export class Submissions {
  private readonly pending = new Map<string, Pending>();
  private idle?: Pending;

  constructor(private readonly commands: ExtensionAPI["getCommands"]) {}

  async prepare(draft: Draft) {
    const prompt = await promptDraft(draft, this.commands);
    const images = prompt.filter(
      (p): p is Picture => typeof p !== "string" && p.type === "image",
    );
    const paths = await Promise.all(images.map(imagePath));
    for (const [i, path] of paths.entries()) {
      if (/\p{Cc}/u.test(path)) {
        throw new Error("An image path contains a control character.");
      }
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
    const text = withPaths(prompt, paths);
    const id = randomUUID();
    const raw = `${plain(draft, true).trim()}\n\n[composer:${id}]`;
    this.pending.set(id, {text, raw, draft, images});
    return raw;
  }

  // Ctrl+Up includes interactive input while it waits in Pi's queue.
  queued() {
    return [...this.pending.values()].flatMap(({draft, time, images}) => {
      if (time === undefined) return [];
      const parts = draft.map((part) =>
        typeof part !== "string" && part.type === "paste" ? part.text : part,
      );
      return [{draft: join(parts), time, images: images.length}];
    });
  }

  clearText() {
    this.idle = undefined;
    for (const [id, item] of this.pending) {
      if (item.images.length === 0) this.pending.delete(id);
    }
  }

  async remember(event: InputEvent) {
    const {text: raw, streamingBehavior} = event;
    if (
      event.source !== "interactive" ||
      !raw ||
      (event.images?.length ?? 0) > 0
    ) {
      return;
    }
    const command = raw.startsWith("/");
    if (!streamingBehavior && !command) return;
    const item: Pending = {
      text: raw,
      raw,
      draft: [raw],
      images: [],
      time: Date.now(),
      followUp: streamingBehavior === "followUp",
    };
    // Include literal queued text: it can equal a different prompt's expansion.
    this.pending.set(randomUUID(), item);
    if (!streamingBehavior) this.idle = item;
    else if (command) {
      const expanded = await expansion(raw, this.commands).catch(() => {});
      if (expanded) item.text = expanded;
    }
  }

  // Only idle prompts pass through before_agent_start, after Pi expands them.
  started(text: string) {
    if (this.idle) this.idle.text = invocation(text);
    this.idle = undefined;
  }

  input(
    event: InputEvent,
  ): InputEventResult | {action: "restore"; draft: Draft} | undefined {
    if (!event.streamingBehavior) this.clearText();
    if (event.source !== "interactive") return;
    const id = RECEIPT.exec(
      event.text.slice(event.text.lastIndexOf("[composer:")),
    )?.[1];
    if (!id) return;
    const item = this.pending.get(id);
    if (!item) return;
    if (item.time !== undefined) return {action: "handled"};
    if (item.raw !== event.text) {
      this.pending.delete(id);
      return {action: "restore", draft: item.draft};
    }
    item.time = Date.now();
    item.followUp = event.streamingBehavior === "followUp";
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
    const hasImages = count > 0 || omitted;
    const clean = invocation(
      note && hasImages ? text.slice(0, -note.length) : text,
    );
    for (const [id, item] of this.deliveryOrder()) {
      // A plain-text message can quote an entire queued image submission.
      if (
        item.time === undefined ||
        item.images.length > 0 !== hasImages ||
        item.text !== clean
      ) {
        continue;
      }
      this.pending.delete(id);
      return {
        draft: item.draft,
        omitted: omitted || count < item.images.length,
      };
    }
  }

  private deliveryOrder() {
    return [...this.pending].toSorted(
      ([, a], [, b]) => Number(!!a.followUp) - Number(!!b.followUp),
    );
  }

  // Match the complete generated submission, never split a prompt on a
  // blank line. The order in the returned string is Pi's, not send order.
  retrieve(text: string, current: Draft): Draft {
    const tail = plain(current, true);
    const hasTail = tail.trim() !== "" && text.endsWith(`\n\n${tail}`);
    const queued = hasTail ? text.slice(0, -tail.length - 2) : text;
    const packets = Map.groupBy(this.deliveryOrder(), ([, item]) =>
      item.time === undefined ? item.raw : item.text,
    );
    this.clearText();
    const spans: {start: number; end: number; draft: Draft}[] = [];
    // A complete skill includes its arguments as a separate paragraph. Match
    // the longer invocation before counting identical standalone messages.
    const longestFirst = [...packets]
      .filter(
        ([packet, items]) =>
          packet !== "" && items.some(([, item]) => item.raw !== item.text),
      )
      .toSorted(([a], [b]) => b.length - a.length);
    for (const [packet, items] of longestFirst) {
      const ranges = packetRanges(queued, packet).filter(
        ({start, end}) =>
          !spans.some((span) => start >= span.start && end <= span.end),
      );
      const hasImages = items.some(([, item]) => item.images.length > 0);
      const ambiguous =
        ranges.length > items.length ||
        (hasImages && items.some(([, item]) => item.images.length === 0));
      for (const [i, {start, end}] of ranges.entries()) {
        const item = items[i];
        if (item) this.pending.delete(item[0]);
        if (ambiguous && !hasImages) continue;
        // A quotation and a real submission can have identical text. Keep
        // the words and require review instead of attaching to either by order.
        const draft: Draft =
          ambiguous || !item ? [packet, " ", {type: "missing"}] : item[1].draft;
        spans.push({start, end, draft});
      }
    }
    // A later input hook can rewrite the prose. A surviving path list is
    // evidence of a lost attachment, not enough to choose its pixels.
    for (const [id, item] of this.pending) {
      if (item.time === undefined || item.images.length === 0) continue;
      const footer = item.text.slice(item.text.lastIndexOf(HEADER) + 2);
      for (const start of packetOffsets(queued, footer)) {
        if (spans.some((span) => start >= span.start && start < span.end)) {
          continue;
        }
        spans.push({
          start,
          end: start + footer.length,
          draft: appendImages("", [], item.images.length),
        });
        this.pending.delete(id);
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
