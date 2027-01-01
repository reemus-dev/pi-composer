import {execFile} from "node:child_process";
import type {Stats} from "node:fs";
import {homedir} from "node:os";
import {isAbsolute, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {
  convertToPng,
  copyToClipboard,
  detectSupportedImageMimeTypeFromFile,
} from "@earendil-works/pi-coding-agent";
import {getNativeClipboard, type NativeClipboard} from "@earendil-works/pi-tui";
import {
  collapsedPaste,
  type Draft,
  expandPastes,
  join as joinDraft,
  type Part,
  type Paste,
  type Picture,
} from "./draft.js";
import {
  imageStat,
  MAX_IMAGE_BYTES,
  readImageBytes,
  readSnapshot,
  SNAPSHOT,
  snapshotPath,
} from "./image-storage.js";
import {clean} from "./text.js";

export {MAX_IMAGE_BYTES};

export class PasteError extends Error {
  readonly text: string;

  constructor(text: string, message: string, cause?: unknown) {
    super(message, {cause});
    this.text = text;
  }
}

/** Paths to check in one paste or scan. */
const MAX_PROBES = 512;
const REVIEW_BATCH =
  "Large paste. Review attachments to choose images (50 MiB total).";
const IMAGE_NAME = /\.(?:png|jpe?g|webp|gif|bmp)$/iu;

type FileToken = {path: string; start: number; end: number};

export type Candidate = FileToken & {
  size: number;
  load: () => Promise<Picture>;
};

// ─── Paths and image files ───

function localPath(cwd: string, raw: string) {
  let name = raw;
  if (raw.startsWith("'") && raw.endsWith("'")) {
    name = raw.slice(1, -1).replaceAll("'\\''", "'");
  } else if (raw.startsWith('"') && raw.endsWith('"')) {
    name = raw.slice(1, -1).replaceAll(/\\(["\\$`])/gu, "$1");
  } else {
    name = raw.replaceAll(/\\([^\w])/gu, "$1");
  }

  if (!name || /\p{Cc}/u.test(name) || /^(?:\/\/|\\\\|[^\s/]+:)/u.test(name)) {
    return;
  }

  return name.startsWith("~/")
    ? resolve(homedir(), name.slice(2))
    : resolve(cwd, name);
}

/** Reads each key once. Create one per paste, scan or copy to limit the reuse. */
function oncePerKey<T, R>(
  read: (value: T) => Promise<R>,
  key: (value: T) => string,
) {
  const pending = new Map<string, Promise<R>>();
  return (value: T) => {
    const id = key(value);
    const result = pending.get(id) ?? read(value);
    pending.set(id, result);
    return result;
  };
}

async function inspect(path: string, info: Stats) {
  if (!info.isFile()) return;
  const mimeType = await detectSupportedImageMimeTypeFromFile(path);
  if (!mimeType) return;

  return {
    size: info.size,
    async load(): Promise<Picture> {
      if (info.size > MAX_IMAGE_BYTES) {
        throw new RangeError(
          `Image exceeds 50 MiB. Choose a smaller file: ${path}`,
        );
      }

      const bytes = await readImageBytes(path, info).catch((cause: unknown) => {
        throw new Error(
          `Cannot read image. Check access and paste again: ${path}`,
          {cause},
        );
      });
      if (!bytes) throw new Error(`Image changed. Paste it again: ${path}`);
      return {type: "image", data: bytes.toString("base64"), mimeType, path};
    },
  };
}

// ─── Paths in prose ───

export function hasImagePath(draft: Draft) {
  return expandPastes(draft).some(
    (part) =>
      typeof part === "string" && /\.(?:png|jpe?g|webp|gif|bmp)\b/iu.test(part),
  );
}

function remoteToken(text: string, end: number) {
  const token =
    text
      .slice(Math.max(0, end - 4096), end)
      .split(/\s/u)
      .at(-1) ?? "";

  return /:\/\/|^(?:[('"<]*\/\/|\\\\)|^[^/]+@[^/]+:/u.test(token);
}

async function regularFile(path: string) {
  return (await imageStat(path).catch(() => {}))?.isFile();
}

async function wholeFile(cwd: string, raw: string) {
  if (!/\s/u.test(raw) || raw.includes("://")) return;
  const path = localPath(cwd, raw);
  if (path && (await regularFile(path))) return path;
}

/**
 * Finds where a path ending at `end` could start, longest first.
 *
 * A quoted or explicit path owns its spaces, even if the file is missing.
 */
function mentionStarts(text: string, previous: number, end: number) {
  const from = Math.max(previous, end - 4096);
  const line = from + text.slice(from, end).lastIndexOf("\n") + 1;
  const starts = text
    .slice(line, end)
    .matchAll(/(?<!\\)[\s([{<,;:=`«“](?=\S)/gu);
  const offsets = [line, ...Array.from(starts, (m) => line + m.index + 1)];

  const quote = text.charAt(end);
  if (quote === '"' || quote === "'") {
    const opening = offsets.findLast((at) => text.charAt(at) === quote);
    if (opening !== undefined) return [opening];
  }

  // A rooted path owns even a spaced parent. For relative parents, try the
  // longest spelling first, not just the word immediately before the slash.
  let last = end;
  for (const at of offsets) {
    const rest = text.slice(at, end);
    const token = /^\S+/u.exec(rest)?.[0];
    if (
      !token?.includes("/") ||
      token === "/" ||
      remoteToken(text, at + token.length)
    ) {
      continue;
    }
    if (/[,;:!?.)}\]]\s/u.test(rest)) continue;
    if (/^(?:~?|\.\.?)\//u.test(token)) return [at];
    // A slash in prose ("input/output then shot.png") is not a root.
    if (!/^\S+\s+\S+\s/u.test(rest)) last = at;
  }

  // Bound filesystem probes for a long line of prose.
  const possible = offsets.filter((at) => at <= last);
  if (possible.length > 32) possible.splice(1, possible.length - 32);
  return possible;
}

function mention(
  text: string,
  cwd: string,
  start: number,
  extensionEnd: number,
): FileToken | undefined {
  const quote = text.charAt(start);
  const quoted =
    (quote === "'" || quote === '"') && text.charAt(extensionEnd) === quote;
  const end = quoted ? extensionEnd + 1 : extensionEnd;
  const raw = text.slice(start, end);

  if (raw.includes("://")) return;
  const path = localPath(cwd, raw);
  if (path) return {start, end, path};
}

/**
 * Finds the image files that `text` mentions.
 *
 * It works back from each extension to include spaces without swallowing prose.
 * Offsets cover the original spelling, including shell escapes and quotes.
 */
export async function candidates(
  text: string,
  cwd: string,
): Promise<Candidate[]> {
  const result: Candidate[] = [];
  let probes = 0;

  const read = oncePerKey(
    async (path: string) => {
      if (++probes > MAX_PROBES) return;
      const info = await imageStat(path);
      return inspect(path, info);
    },
    (path) => path,
  );

  const raw = text.trim();
  const whole = IMAGE_NAME.test(raw) ? await wholeFile(cwd, raw) : undefined;
  if (whole) {
    const image = await read(whole).catch(() => {});
    const start = text.indexOf(raw);
    return image
      ? [{start, end: start + raw.length, path: whole, ...image}]
      : [];
  }

  const endings =
    /\.(?:png|jpe?g|webp|gif|bmp)(?=$|[\s'",;:!?)\]}>«»”\u0060]|\.(?:\s|$))/giu;
  let previous = 0;
  for (const match of text.matchAll(endings)) {
    if (probes > MAX_PROBES) break;

    const end = match.index + match[0].length;
    const starts = remoteToken(text, end)
      ? []
      : mentionStarts(text, previous, end);
    previous = end;

    for (const start of starts) {
      const file = mention(text, cwd, start, end);
      if (!file) continue;
      const image = await read(file.path).catch(() => {});
      if (!image) continue;
      result.push({...file, ...image});
      previous = file.end;
      break;
    }
  }

  return result;
}

// ─── Dropped and pasted paths ───

/**
 * Splits text at line breaks and before each new absolute path, which separates
 * unquoted drops, but not inside shell quotes.
 */
function* pathLines(text: string) {
  const boundaries =
    /'(?:'\\''|[^'\r\n])*'|"(?:\\.|[^"\\\r\n])*"|[\r\n]|[ \t](?=\/)/gu;
  let start = 0;
  for (const match of text.matchAll(boundaries)) {
    if (match[0].length > 1) continue;
    yield {raw: text.slice(start, match.index), start};
    start = match.index + 1;
  }

  yield {raw: text.slice(start), start};
}

async function droppedFile(cwd: string, raw: string) {
  const name =
    /^(?:'(?:'\\''|[^'])*'|"(?:\\.|[^"\\])*"|(?:\\.|[^\s\\])+)(?=\s|$)/u.exec(
      raw,
    )?.[0];
  if (!name) return;

  const path = localPath(cwd, name);
  if (!path) return;

  // Finder supplies unquoted names with spaces. Extend only to a real file.
  if (!/\.[\w-]+['"]?$/u.test(name) && name.length < raw.length) {
    const rest = /^.*?\.[\w-]+(?=\s|$)/u.exec(raw)?.[0];
    if (rest) {
      const longer = await wholeFile(cwd, rest);
      if (longer) return {path: longer, length: rest.length};
    }
    // Don't attach a cwd suffix of a missing path with spaces.
    if (/^(?:~?|\.\.?)\//u.test(name) && !(await regularFile(path))) return;
  }

  if (/^(?:['"]|~?\/|\.\.?\/)/u.test(name) || /\.[\w-]+$/u.test(name)) {
    return {path, length: name.length};
  }
}

async function parsePaths(text: string, cwd: string) {
  const files: FileToken[] = [];
  if (text.includes("://") || text.includes("\0")) return;

  for (const line of pathLines(text)) {
    const raw = line.raw.trim();
    if (!raw) continue;

    if (files.length >= MAX_PROBES) throw new PasteError(text, REVIEW_BATCH);

    const offset = line.start + line.raw.indexOf(raw);
    const whole = await wholeFile(cwd, raw);
    if (whole) {
      files.push({path: whole, start: offset, end: offset + raw.length});
      continue;
    }

    let at = 0;
    while (at < raw.length) {
      if (files.length >= MAX_PROBES) throw new PasteError(text, REVIEW_BATCH);
      const file = await droppedFile(cwd, raw.slice(at));
      if (!file) return;
      const start = offset + at;
      files.push({path: file.path, start, end: start + file.length});
      at += file.length;
      while (at < raw.length && /\s/u.test(raw.charAt(at))) at++;
    }
  }

  return files;
}

function hasArguments(text: string, start: number, end: number) {
  return (
    /(?:^|[\r\n])[ \t]*$/u.test(text.slice(0, start)) &&
    /^[ \t]+\S/u.test(text.slice(end))
  );
}

async function capture(
  text: string,
  files: FileToken[],
  source: "text" | "files",
): Promise<Draft | undefined> {
  const images: Candidate[] = [];
  const metadata = oncePerKey(imageStat, (path) => path);

  let remaining = MAX_IMAGE_BYTES;
  let count = 0;
  const detect = oncePerKey(
    async ({path, info}: {path: string; info: Stats}) => {
      const image = await inspect(path, info);
      if (!image) return;
      remaining -= image.size;
      count++;
      if (count > 6 || remaining < 0) {
        throw new PasteError(text, REVIEW_BATCH);
      }
      return image;
    },
    ({path}) => path,
  );

  for (const {path, start, end} of files) {
    try {
      const info = await metadata(path).catch(
        (error: NodeJS.ErrnoException) => {
          if (
            source === "files" ||
            (error.code !== "ENOENT" &&
              error.code !== "ENOTDIR" &&
              error.code !== "ENAMETOOLONG")
          ) {
            throw error;
          }
        },
      );

      // An executable or unresolved dotted command (python3.12) isn't a drop.
      if (
        source === "text" &&
        hasArguments(text, start, end) &&
        (info ? (info.mode & 0o111) !== 0 : !IMAGE_NAME.test(path))
      ) {
        return;
      }

      if (!info?.isFile()) continue;
      const image = await detect({path, info});
      if (image) {
        images.push({path, start, end, ...image});
      } else if (IMAGE_NAME.test(path)) {
        throw new PasteError(
          text,
          `Unsupported image. Try a PNG or JPEG: ${path}`,
        );
      }
    } catch (cause) {
      if (cause instanceof PasteError) throw cause;
      throw new PasteError(
        text,
        `Cannot read file. Check access and paste again: ${path}`,
        cause,
      );
    }
  }

  if (images.length === 0) return;

  const draft: Part[] = [];
  const read = oncePerKey(
    (image: Candidate) => image.load(),
    (image) => image.path,
  );

  let at = 0;
  for (const image of images) {
    if (image.start > at) draft.push(text.slice(at, image.start));
    try {
      draft.push(await read(image));
    } catch (cause) {
      throw new PasteError(
        text,
        cause instanceof Error ? cause.message : "Cannot read image.",
        cause,
      );
    }

    at = image.end;
  }

  if (at < text.length) draft.push(text.slice(at));
  return draft;
}

export async function pastedPaths(
  text: string,
  cwd: string,
): Promise<Draft | undefined> {
  if (
    !/\.(?:png|jpe?g|webp|gif|bmp)(?=['"\s]|$)/iu.test(text) &&
    !isAbsolute(text.trimStart())
  ) {
    return;
  }

  const files = await parsePaths(text, cwd);
  if (files) return capture(text, files, "text");
}

// ─── Clipboard ───

/**
 * Runs copies in order, so a slow History read can't overwrite a later
 * selection.
 */
let copying = Promise.resolve();

export function copyDraft(read: () => Draft | Promise<Draft>) {
  const next = copying.then(read).then(inlinePaths).then(copyToClipboard);
  copying = next.catch(() => {});
  return next;
}

/**
 * Clipboard text and slash arguments use the captured pixels, not mutable
 * source files.
 */
export async function inlinePaths(
  draft: Draft,
  use: "shared" | "command" = "shared",
) {
  const copy = oncePerKey(
    (picture: Picture) => snapshotPath(picture, use),
    (picture) => picture.data,
  );
  const pieces = await Promise.all(
    expandPastes(draft).map(async (part) => {
      if (typeof part === "string") return part;
      if (part.type === "missing") {
        throw new Error("Cannot copy a missing image.");
      }
      return copy(part);
    }),
  );
  return pieces.join("");
}

export async function* copies(text: string) {
  let remaining = MAX_IMAGE_BYTES;
  const read = oncePerKey(
    async (path: string) => {
      const picture = await readSnapshot(path, remaining);
      if (picture) remaining -= Buffer.byteLength(picture.data, "base64");
      return picture;
    },
    (path) => path,
  );

  for (const match of text.matchAll(SNAPSHOT)) {
    const start = match.index;
    const end = start + match[0].length;
    if (remoteToken(text, end)) continue;
    const part = (await read(match[0])) ?? {type: "missing" as const};
    yield {start, end, part};
  }
}

export async function pastedText(text: string, cwd: string) {
  const parts: Part[] = [];
  let start = 0;
  let missing = false;

  for await (const copy of copies(text)) {
    if (copy.part.type === "missing") missing = true;
    parts.push(text.slice(start, copy.start), copy.part);
    start = copy.end;
  }

  if (start) {
    const draft = joinDraft(parts, [text.slice(start)]);
    const paste = collapsedPaste(text, draft);
    return {text: missing ? text : "", draft: paste ? [paste] : draft};
  }

  return {text, draft: await pastedPaths(text, cwd)};
}

function pasteCommand(command: string, ...args: string[]) {
  return new Promise<Buffer | undefined>((done) => {
    execFile(
      command,
      args,
      {
        encoding: "buffer",
        timeout: 3000,
        maxBuffer: 32 * 1024 * 1024,
      },
      (error, stdout) => done(error ? undefined : stdout),
    );
  });
}

/** Prefers the active Wayland clipboard over a potentially stale X11 selection. */
async function waylandClipboard(): Promise<NativeClipboard | undefined> {
  if (process.platform !== "linux" || !process.env.WAYLAND_DISPLAY) return;

  const types = (await pasteCommand("wl-paste", "--list-types"))
    ?.toString()
    .split(/\r?\n/u);
  if (!types) return;

  const read = async (type: string) =>
    (await pasteCommand("wl-paste", "--no-newline", "--type", type)) ??
    unavailable();

  return {
    async getFilePaths() {
      if (!types.includes("text/uri-list")) return null;
      const urls = (await read("text/uri-list"))
        ?.toString()
        .split(/\r?\n/u)
        .filter(Boolean);

      if (urls?.every((url) => url.startsWith("file://"))) {
        return urls.map((url) => fileURLToPath(url));
      }
      return null;
    },
    async getImage() {
      const image = types.find((type) => type.startsWith("image/"));
      return image ? read(image) : null;
    },
    async getText() {
      const type =
        types.find((value) => /^text\/plain(?:;|$)/iu.test(value)) ??
        types.find((value) => value === "UTF8_STRING" || value === "text");
      return type ? (await read(type)).toString() : null;
    },
  };
}

async function pixels(bytes: Uint8Array): Promise<Picture> {
  const data = Buffer.from(bytes).toString("base64");
  if (data.startsWith("iVBORw0KGgo")) {
    return {type: "image", data, mimeType: "image/png"};
  }

  const png = await convertToPng(data, "application/octet-stream");
  if (!png) {
    throw new TypeError(
      "Cannot read clipboard image. Save it as a PNG and paste its path.",
    );
  }
  return {type: "image", ...png};
}

function unavailable(): never {
  throw new PasteError(
    "",
    "Clipboard unavailable. Paste text or drop image paths in the editor.",
  );
}

export async function readPaste(
  text: string | undefined,
  cwd: string,
  repeat: Paste | undefined,
) {
  const input = text ?? (await clipboard());
  if (typeof input !== "string") return input;
  const value = text ?? clean(input);
  // Only captured copies can skip file checks. A plain paste may be a batch
  // of paths that still exceeds the attachment limit.
  if (repeat?.content && value === repeat.text) {
    return {text: value, draft: undefined};
  }
  return pastedText(value, cwd);
}

async function clipboard() {
  try {
    return await readClipboard();
  } catch (cause) {
    if (cause instanceof PasteError) throw cause;
    throw new PasteError(
      "",
      cause instanceof Error ? cause.message : "Cannot paste clipboard.",
      cause,
    );
  }
}

async function readClipboard() {
  await copying;
  const native = (await waylandClipboard()) ?? getNativeClipboard();

  // Fall through on absent formats, not failed transfers: Enter may already be queued.
  const paths = await native?.getFilePaths?.().catch(unavailable);
  if (paths && paths.length > 0) {
    const raw = paths.join("\n");
    let start = 0;
    const files = paths.map((path) => {
      const end = start + path.length;
      const file = {path, start, end};
      start = end + 1;
      return file;
    });

    return {text: raw, draft: await capture(raw, files, "files")};
  }

  const bytes = await native?.getImage().catch(unavailable);
  if (bytes) {
    if (bytes.length === 0) unavailable();
    return {text: "", draft: [await pixels(bytes)]};
  }

  let text = await native?.getText().catch(unavailable);
  if (text === undefined && process.platform === "darwin") {
    text = (await pasteCommand("pbpaste"))?.toString();
  }
  if (text === undefined) unavailable();

  if (text) return text;
}
