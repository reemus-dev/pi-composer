import {AsyncLocalStorage} from "node:async_hooks";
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
} from "./draft.js";
import {imagePath} from "./image-storage.js";
import {inlinePaths} from "./media.js";

// ─── Generated path lists ───

const HEADER = "\n\nImage paths (Pi Composer):\n";
/** Notes Pi appends when it resizes, converts or omits images. */
const NOTES =
  /(?:\n\n\[Image(?: omitted: [^\n]+| converted from [^\n]+|: original \d+x\d+, displayed at [^\n]+)\](?:\n\[Image[^\n]*\])*)$/u;
const IMAGE = /\[Image (\d+)\]/gu;
/** Temporary identifier that ties queued text to its submission. */
const RECEIPT = /\[composer:([a-f0-9-]{36})\]/gu;

/** Source path of each numbered occurrence of an image label. */
type Locations = Map<number, string>;

function locations(text: string) {
  const boundary = text.lastIndexOf(HEADER);
  if (boundary < 0) return;
  const body = text.slice(0, boundary);
  if (!body.includes("[Image 1]")) return;

  const entries: Locations[] = [];
  for (const line of text.slice(boundary + HEADER.length).split("\n")) {
    const match =
      /^Image (\d+)(?: \(occurrences? (\d+(?:,\d+)*)\))?: (.+)$/u.exec(line);
    if (!match?.[3]) return;

    const id = Number(match[1]);
    if (id === entries.length + 1) entries.push(new Map());
    const paths = entries[id - 1];
    if (!paths || id !== entries.length) return;

    for (const occurrence of (match[2] ?? "1").split(",").map(Number)) {
      if (
        !Number.isSafeInteger(occurrence) ||
        occurrence < 1 ||
        paths.has(occurrence)
      ) {
        return;
      }
      paths.set(occurrence, match[3]);
    }
  }

  return {body, entries};
}

/**
 * Hides Composer's path list. Pi's notes keep their wording, and warnings stay
 * unstyled.
 */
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

// ─── Recorded messages ───

/**
 * Keeps the text and appends the chips, for messages without reliable inline
 * positions.
 */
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

/**
 * Reads messages from pi-paster, which listed its nonconsecutive placeholder
 * IDs in reading order.
 *
 * Only a complete, unambiguous mapping identifies the generated lines.
 */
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

  const legacy = paster(clean, known);
  if (legacy) return legacy;

  return images.length > 0
    ? appendImages(clean, images, missing)
    : join([invocation(text)]);
}

function restore(
  body: string,
  entries: Locations[],
  images: readonly Picture[],
) {
  const complete = entries.length === images.length;
  const result: Part[] = [];
  const occurrences = new Map<number, number>();
  let at = 0;

  for (const match of body.matchAll(IMAGE)) {
    const id = Number(match[1]);
    const count = (occurrences.get(id) ?? 0) + 1;
    occurrences.set(id, count);

    const entry = entries[id - 1];
    const path = entry?.get(count);
    if (!entry || !path) continue;
    entry.delete(count);

    const picture = images[id - 1];
    result.push(
      body.slice(at, match.index),
      complete && picture?.data ? {...picture, path} : {type: "missing"},
    );
    at = match.index + match[0].length;
  }

  result.push(body.slice(at));
  for (const entry of entries) {
    if (entry.size > 0) result.push(" ", {type: "missing"});
  }
  return join(result);
}

// ─── Outgoing prompts ───

function withPaths(draft: Draft, paths: string[]) {
  // A literal label can span text and several expanded pastes. Count it in
  // the final body, but mark only offsets that came from real references.
  let body = "";
  const references = new Map<number, string>();
  const positions: {count: number; paths: Map<string, number[]>}[] = [];

  for (const {part, text, number} of numbered(draft)) {
    if (typeof part === "string") {
      body += part;
    } else if (part.type === "paste") {
      body += part.text;
    } else {
      const path = paths[references.size];
      if (!path) throw new Error("Missing image path.");
      references.set(body.length, path);
      body += text;
      if (number > positions.length) {
        positions.push({count: 0, paths: new Map()});
      }
    }
  }

  for (const match of body.matchAll(IMAGE)) {
    const position = positions[Number(match[1]) - 1];
    if (!position) continue;
    position.count++;

    const path = references.get(match.index);
    if (!path) continue;
    const real = position.paths.get(path) ?? [];
    real.push(position.count);
    position.paths.set(path, real);
  }

  const lines: string[] = [];
  for (const [i, position] of positions.entries()) {
    for (const [path, real] of position.paths) {
      let which = "";
      if (real.length > 1) {
        which = ` (occurrences ${real.join(",")})`;
      } else if (real[0] !== 1 || position.paths.size > 1) {
        which = ` (occurrence ${real[0]})`;
      }
      lines.push(`Image ${i + 1}${which}: ${path}`);
    }
  }

  return body.trim() + HEADER + lines.join("\n");
}

/**
 * Pi's interactive commands, which `getCommands()` leaves out.
 *
 * [UNTIL] Pi exposes them there. When updating Pi, check this list against
 * `setupEditorSubmitHandler`.
 */
const BUILTINS = new Set(
  `settings model tree thinking scoped-models export import share bug copy name
  session changelog hotkeys fork clone trust login logout new compact resume
  reload quit debug arminsayshi radius dementedelves`.split(/\s+/u),
);

/** Plain input can go straight to Pi. Only images need async preparation. */
export function submissionText(draft: Draft) {
  let images = false;
  for (const {part, number} of numbered(draft)) {
    if (typeof part === "string") continue;
    if (part.type === "missing") {
      throw new Error(
        `Remove or replace missing image ${number} before sending.`,
      );
    }
    if (part.type === "image") images = true;
  }
  return images ? undefined : plain(draft, "expanded").trim();
}

// Pi awaits command execution, but a prompt's promise confirms queueing.
// Follow-up bypasses the interactive built-ins while Pi is working.
export function runsCommand(
  text: string,
  follow: boolean,
  commands: ExtensionAPI["getCommands"],
) {
  if (!follow && text.startsWith("!")) return text !== "!" && text !== "!!";
  if (!text.startsWith("/")) return false;
  const [name, args] = text.slice(1).split(" ", 2);
  if (!name) return false;
  // Pi 1.10 reserves /radius but disables its interactive handler.
  if (!follow && name !== "radius" && BUILTINS.has(name)) {
    return (
      args === undefined ||
      /^(model|thinking|export|import|bug|name|login|compact)$/u.test(name)
    );
  }
  return commands().some(
    (entry) => entry.source === "extension" && entry.name === name,
  );
}

function expandPastes(draft: Draft) {
  return join(
    draft.map((part) =>
      typeof part !== "string" && part.type === "paste" ? part.text : part,
    ),
  );
}

/**
 * Returns the prompt for image blocks, or undefined to let Pi handle inline
 * paths.
 */
async function richPrompt(draft: Draft, commands: ExtensionAPI["getCommands"]) {
  const [first, ...rest] = expandPastes(draft);
  if (typeof first !== "string") return draft;
  const text = first.trimStart();
  if (text.startsWith("!")) {
    throw new Error("Shell commands cannot include images.");
  }

  const prefix = /^\/(\S+)(\s*)/u.exec(text);
  const name = prefix?.[1];
  if (!name) return draft;

  const available = commands();
  // Pi dispatches extensions before input, splitting on a literal space.
  const dispatch = text.slice(1).split(" ", 1)[0];
  if (
    BUILTINS.has(name) ||
    available.some(
      (entry) =>
        entry.source === "extension" &&
        (entry.name === dispatch || entry.name === name),
    )
  ) {
    return;
  }

  // An unregistered name with another slash is a filesystem path.
  const command = available.find((entry) => entry.name === name);
  if (!command) return name.includes("/") ? draft : undefined;

  if (!prefix[2]) return;

  const args = join([text.slice(prefix[0].length)], rest);
  if (command.source === "skill") {
    if (dispatch !== name) return;
    return join([`/${name} `], args);
  }

  return richTemplate(command.sourceInfo.path, args, available);
}

/**
 * Substitute once before numbering. Pi's own expansion can split or drop
 * arguments.
 */
async function richTemplate(
  path: string,
  args: Draft,
  available: ReturnType<ExtensionAPI["getCommands"]>,
) {
  // Pi can still expand its cached template if the file is no longer readable.
  let template: string;
  try {
    template = stripFrontmatter(await readFile(path, "utf8"));
  } catch {
    return;
  }

  // Match Pi's argument syntax, not unrelated expressions such as ${HOME}.
  const slots = template.match(
    /\$(?:@|ARGUMENTS|\d+|\{(?:\d+|ARGUMENTS|@):-[^}]*\}|\{@:\d+(?::\d+)?\})/gu,
  );
  const slot = slots?.[0];
  if (slots?.length !== 1 || (slot !== "$@" && slot !== "$ARGUMENTS")) {
    return;
  }

  const at = template.indexOf(slot);
  const expanded = join([template.slice(0, at)], args, [
    template.slice(at + slot.length),
  ]);

  const next = /^\/(\S+)/u.exec(plain(expanded, "expanded").trimStart())?.[1];
  if (
    next &&
    available.some(
      (entry) => entry.name === next && entry.source !== "extension",
    )
  ) {
    return;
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

/**
 * Predicts how Pi will expand `text`, because a compaction flush can start
 * several inputs before the first run.
 *
 * The result is only for matching. Pi's own text-only submission stays as it
 * is.
 */
async function expansion(text: string, commands: ExtensionAPI["getCommands"]) {
  const name = /^\/(\S+)/u.exec(text)?.[1];
  if (!name) return;

  const command = commands().find((c) => c.name === name);
  if (command?.source === "skill" && text.startsWith(`/${name} `)) {
    return `/${name} ${text.slice(name.length + 2).trim()}`.trimEnd();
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

// ─── Pending submissions ───

type Prepared = {text: string; draft: Draft; images: Picture[]};
type Pending = Prepared & {
  raw: string;
  time: number;
  mode: "waiting" | "idle" | "steer" | "followUp" | "recovery";
  /** Submitted while Pi was busy and not handled directly. */
  held: boolean;
};

/** Where one submission sits in the text Pi returns from its queue. */
type Packet = {start: number; end: number; draft: Draft};

function inQueue(item: Pending) {
  return (
    item.mode === "steer" ||
    item.mode === "followUp" ||
    (item.mode === "idle" && item.held)
  );
}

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

  const skill = /^\/skill:(\S+)(?: ([\s\S]+))?$/u.exec(packet);
  if (!skill) return ranges;

  const opening = `<skill name="${skill[1]}" location="`;
  const closing = "\n</skill>";
  const suffix = skill[2] ? `\n\n${skill[2]}` : "";

  // parseSkillBlock alone can backtrack across other messages to a later
  // closing tag. Bound each candidate before asking Pi to parse it.
  for (const match of text.matchAll(/(?:^|\n\n)(?=<skill name=")/gu)) {
    const start = match.index + match[0].length;
    if (!text.startsWith(opening, start)) continue;
    const close = text.indexOf(closing, start);
    if (close < 0 || !text.startsWith(suffix, close + closing.length)) continue;

    const end = close + closing.length + suffix.length;
    if (
      (end === text.length || text.startsWith("\n\n", end)) &&
      invocation(text.slice(start, end)) === packet
    ) {
      ranges.push({start, end});
    }
  }

  return ranges;
}

/**
 * Tracks submissions from send to delivery or retrieval, so each keeps its own
 * attachments.
 *
 * Pi may hold raw text before input (compaction), or the transformed text
 * afterwards (streaming). The one-use receipt never reaches the transcript.
 */
export class Submissions {
  private readonly pending = new Map<string, Pending>();
  private readonly consumed = new Set<string>();
  private readonly direct = new AsyncLocalStorage<string>();

  constructor(private readonly commands: ExtensionAPI["getCommands"]) {}

  /** Reload replaces the extension, but not Pi's queues or their receipts. */
  adopt(previous: Submissions) {
    for (const [id, item] of previous.pending) this.pending.set(id, item);
    for (const id of previous.consumed) this.consumed.add(id);
  }

  async prepare(draft: Draft): Promise<Prepared> {
    const prompt = await richPrompt(draft, this.commands);
    if (!prompt) {
      return {
        text: (await inlinePaths(draft, "command")).trim(),
        draft,
        images: [],
      };
    }

    const images: Picture[] = [];
    const sources = new Map<number, Map<string | undefined, Promise<string>>>();
    const paths: Promise<string>[] = [];

    for (const {part, number} of numbered(prompt)) {
      if (typeof part === "string" || part.type !== "image") continue;

      let group = sources.get(number);
      if (!group) {
        images.push(part);
        group = new Map();
        sources.set(number, group);
      }

      const path = group.get(part.path) ?? this.sourcePath(part);
      group.set(part.path, path);
      paths.push(path);
    }

    return {text: withPaths(prompt, await Promise.all(paths)), draft, images};
  }

  private async sourcePath(image: Picture) {
    const path = await imagePath(image);
    if (/\p{Cc}/u.test(path)) {
      throw new Error("An image path contains a control character.");
    }

    // Even a restored compaction batch can refer to earlier contents at any source path.
    for (const other of this.pending.values()) {
      if (
        other.draft.some(
          (p) =>
            typeof p !== "string" &&
            p.type === "image" &&
            p.path === path &&
            p.data !== image.data,
        )
      ) {
        return imagePath({...image, path: undefined});
      }
    }

    return path;
  }

  submit<T>(prepared: Prepared, busy: boolean, send: (raw: string) => T) {
    // Only image blocks need a receipt. Commands can consume the text before input.
    if (prepared.images.length === 0) return send(prepared.text);

    const id = randomUUID();
    const raw = `${plain(prepared.draft, "expanded").trim()}\n\n[composer:${id}]`;
    this.pending.set(id, {
      ...prepared,
      raw,
      held: busy,
      time: Date.now(),
      mode: "waiting",
    });

    // Streaming input runs in the submit handler. A compaction flush runs
    // separately, sometimes with the very same streamingBehavior.
    return this.direct.run(id, send, raw);
  }

  /** Directory history includes interactive input while it waits in Pi's queue. */
  queued() {
    return [...this.pending.values()].flatMap((item) => {
      if (!inQueue(item) && !(item.mode === "waiting" && item.held)) return [];
      const {draft, time, images} = item;
      return [{draft: expandPastes(draft), time, images: images.length}];
    });
  }

  /**
   * Drops submissions that Pi won't deliver and keeps held ones for recovery.
   *
   * Pi has no preflight failure event. Idle input supersedes a direct attempt,
   * but a compaction flush can emit several idle inputs before
   * `message_start`.
   */
  release(scope: "idle" | "settled") {
    for (const [id, item] of this.pending) {
      if (
        item.mode === "waiting" ||
        (scope === "idle" && (item.mode !== "idle" || item.held))
      ) {
        continue;
      }

      if (item.held) item.mode = "recovery";
      else this.pending.delete(id);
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
      mode: streamingBehavior ?? "idle",
      held: false,
    };

    // Include literal queued text: it can equal a different prompt's expansion.
    this.pending.set(randomUUID(), item);

    if (command) {
      const expanded = await expansion(raw, this.commands).catch(() => {});
      if (expanded) item.text = expanded;
    }
  }

  private receipt(text: string) {
    const direct = this.direct.getStore();
    if (direct && this.pending.get(direct)?.mode === "waiting") return direct;

    const at = text.lastIndexOf("[composer:");
    if (at >= 0) return text.slice(at).matchAll(RECEIPT).next().value?.[1];
  }

  input(
    event: InputEvent,
  ): InputEventResult | {action: "restore"; draft: Draft} | undefined {
    if (event.source !== "interactive") return;

    const id = this.receipt(event.text);
    const item = id ? this.pending.get(id) : undefined;

    if (
      !event.streamingBehavior &&
      !item?.held &&
      (!item || item.mode === "waiting")
    ) {
      this.release("idle");
    }

    if (!id) return;
    if (this.consumed.has(id)) return {action: "handled"};
    if (!item) return;

    if (item.raw !== event.text || item.mode !== "waiting") {
      this.pending.delete(id);
      this.consumed.add(id);
      return {action: "restore", draft: item.draft};
    }

    if (this.direct.getStore() === id) item.held = false;
    item.mode = event.streamingBehavior ?? "idle";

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
        item.mode === "waiting" ||
        item.mode === "recovery" ||
        item.images.length > 0 !== hasImages ||
        item.text !== clean
      ) {
        continue;
      }

      this.pending.delete(id);
      if (item.images.length > 0) this.consumed.add(id);
      return {
        draft: item.draft,
        omitted: omitted || count < item.images.length,
      };
    }
  }

  private deliveryOrder() {
    return [...this.pending].toSorted(
      ([, a], [, b]) =>
        Number(a.mode === "followUp") - Number(b.mode === "followUp"),
    );
  }

  // ─── Retrieval from Pi's queue ───

  /**
   * Finds raw packets, which are reserved first because a raw draft may quote a
   * complete transformed message, including the generated path list of another
   * queued entry.
   */
  private receipts(queued: string) {
    const raw = new Map<string, Packet>();
    for (const [id, item] of this.pending) {
      if (item.images.length === 0) continue;
      const start = packetOffsets(queued, item.raw)[0];
      if (start !== undefined) {
        raw.set(id, {start, end: start + item.raw.length, draft: item.draft});
      }
    }
    return raw;
  }

  /** Finds each submission in the queue text and removes it from `pending`. */
  private claim(queued: string) {
    const entries = this.deliveryOrder();
    const raw = this.receipts(queued);
    const spans = [...raw.values()];

    const packets = Map.groupBy(
      entries.filter(
        ([id, item]) =>
          inQueue(item) || (item.mode === "recovery" && raw.has(id)),
      ),
      ([, item]) => item.text,
    );

    // A complete skill includes its arguments as a separate paragraph. Match
    // the longer invocation before counting identical standalone messages.
    const longestFirst = [...packets]
      .filter(
        ([packet, items]) =>
          packet !== "" &&
          (packet.startsWith("/skill:") ||
            packet.includes('<skill name="') ||
            items.some(([, item]) => item.raw !== item.text)),
      )
      .toSorted(([a], [b]) => b.length - a.length);

    for (const [packet, items] of longestFirst) {
      const ranges = packetRanges(queued, packet).filter(
        ({start, end}) =>
          !spans.some((span) => start < span.end && end > span.start),
      );

      const hasImages = items.some(([, item]) => item.images.length > 0);
      const ambiguous =
        ranges.length > items.length ||
        (hasImages && items.some(([, item]) => item.images.length === 0));

      for (const [i, {start, end}] of ranges.entries()) {
        const item = items[i];
        if (ambiguous && !hasImages) continue;
        if (item) {
          const alias = raw.get(item[0]);
          if (alias && !ambiguous) alias.draft = [];
          this.pending.delete(item[0]);
        }

        // A quotation and a real submission can have identical text. Keep
        // the words and require review instead of attaching to either by order.
        const draft: Draft =
          ambiguous || !item ? [packet, " ", {type: "missing"}] : item[1].draft;
        spans.push({start, end, draft});
      }
    }

    for (const [id, item] of entries) {
      if (raw.has(id) || (inQueue(item) && item.images.length === 0)) {
        this.pending.delete(id);
      }
      if (item.images.length > 0 && !this.pending.has(id)) {
        this.consumed.add(id);
      }
    }

    return spans;
  }

  /**
   * Restores the drafts behind the text Pi returns from its queue.
   *
   * It matches complete generated submissions, because a prompt can contain
   * blank lines too. The order in the returned string is Pi's, not send order.
   */
  retrieve(text: string, current: Draft): Draft {
    const tail = plain(current, "expanded");
    const hasTail = tail.trim() !== "" && text.endsWith(`\n\n${tail}`);
    const queued = hasTail ? text.slice(0, -tail.length - 2) : text;
    const spans = this.claim(queued);

    // A later input hook can rewrite the prose. A surviving path list is
    // evidence of a lost attachment, not enough to choose its pixels.
    for (const [id, item] of this.pending) {
      if (!inQueue(item) || item.images.length === 0) continue;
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
        this.consumed.add(id);
      }
    }

    // A partially successful batch may also contain an already recorded
    // receipt. Keep the words but block a silent second submission.
    for (const match of queued.matchAll(RECEIPT)) {
      if (match[1] && this.consumed.has(match[1])) {
        spans.push({
          start: match.index,
          end: match.index + match[0].length,
          draft: [{type: "missing"}],
        });
      }
    }

    const result: Part[] = [];
    let at = 0;
    for (const span of spans.toSorted(
      (a, b) => a.start - b.start || b.end - a.end,
    )) {
      if (span.start < at) continue;

      const gap = queued.slice(at, span.start);
      result.push(
        span.draft.length > 0 ? gap : gap.replace(/\n\n$/u, ""),
        ...span.draft,
      );

      at = span.end;
      if (span.draft.length === 0 && !gap && queued.startsWith("\n\n", at)) {
        at += 2;
      }
    }

    result.push(queued.slice(at));
    return join(result, hasTail ? ["\n\n", ...current] : []);
  }
}
