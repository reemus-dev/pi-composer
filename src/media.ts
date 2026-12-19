import {execFile} from "node:child_process";
import {readFile, stat} from "node:fs/promises";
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
  type Draft,
  join as joinDraft,
  type Part,
  type Picture,
} from "./draft.js";
import {readSnapshot, SNAPSHOT, snapshotPath} from "./paths.js";

export class PasteError extends Error {
  readonly text: string;

  constructor(text: string, message: string, cause?: unknown) {
    super(message, {cause});
    this.text = text;
  }
}

const IMAGE_NAME = /\.(?:png|jpe?g|webp|gif|bmp)$/iu;
type FileToken = {path: string; start: number; end: number};
export type Candidate = FileToken & {picture: Picture};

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

// Limit reuse to a single paste, scan or copy.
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

async function pictureAt(
  path: string,
  signal?: AbortSignal,
): Promise<Picture | undefined> {
  if (path.matchAll(SNAPSHOT).next().value?.[0] === path) {
    return readSnapshot(path);
  }
  const mimeType = await detectSupportedImageMimeTypeFromFile(path);
  if (mimeType) {
    return {
      type: "image",
      data: await readFile(path, {encoding: "base64", signal}),
      mimeType,
      path,
    };
  }
}

function remoteToken(text: string, end: number) {
  const token =
    text
      .slice(Math.max(0, end - 4096), end)
      .split(/\s/u)
      .at(-1) ?? "";
  return /:\/\/|^(?:[('"<]*\/\/|\\\\)|^[^/]+@[^/]+:/u.test(token);
}

async function wholeFile(cwd: string, raw: string) {
  if (!/\s/u.test(raw) || raw.includes("://")) return;
  const path = localPath(cwd, raw);
  if (path && (await stat(path).catch(() => {}))?.isFile()) return path;
}

// A quoted or explicit path owns its spaces, even if the file is missing.
function mentionStarts(text: string, previous: number, end: number) {
  const from = Math.max(previous, end - 4096);
  const line = from + text.slice(from, end).lastIndexOf("\n") + 1;
  const starts = text.slice(line, end).matchAll(/(?<!\\)[\s([{<,=`](?=\S)/gu);
  const offsets = [line, ...Array.from(starts, (m) => line + m.index + 1)];

  const quote = text.charAt(end);
  if (quote === '"' || quote === "'") {
    const opening = offsets.findLast((at) => text.charAt(at) === quote);
    if (opening !== undefined) return [opening];
  }
  const explicit = offsets.findLast((at) =>
    /^[^\s/]*\//u.test(text.slice(at, end)),
  );
  if (explicit !== undefined) return [explicit];
  // Bound filesystem probes for a long line of prose.
  if (offsets.length > 32) offsets.splice(1, offsets.length - 32);
  return offsets;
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

// Work back from each extension to include spaces without swallowing prose.
// Offsets cover the original spelling, including shell escapes and quotes.
export async function candidates(
  text: string,
  cwd: string,
  signal?: AbortSignal,
): Promise<Candidate[]> {
  if (signal?.aborted) return [];
  const result: Candidate[] = [];
  const read = oncePerKey(
    async (path: string) => {
      if ((await stat(path)).isFile() && !signal?.aborted) {
        return pictureAt(path, signal);
      }
    },
    (path) => path,
  );
  const raw = text.trim();
  const whole = IMAGE_NAME.test(raw) ? await wholeFile(cwd, raw) : undefined;
  if (whole && !signal?.aborted) {
    const picture = await read(whole).catch(() => {});
    const start = text.indexOf(raw);
    return picture && !signal?.aborted
      ? [{start, end: start + raw.length, path: whole, picture}]
      : [];
  }
  const endings =
    /\.(?:png|jpe?g|webp|gif|bmp)(?=$|[\s'",;:!?)\]}>«»\u0060]|\.(?:\s|$))/giu;
  let previous = 0;
  for (const match of text.matchAll(endings)) {
    if (signal?.aborted) return [];
    const end = match.index + match[0].length;
    const starts = mentionStarts(text, previous, end);
    previous = end;
    if (remoteToken(text, end)) continue;
    for (const start of starts) {
      const file = mention(text, cwd, start, end);
      if (!file) continue;
      const picture = await read(file.path).catch(() => {});
      if (signal?.aborted) return [];
      if (!picture) continue;
      result.push({...file, picture});
      previous = file.end;
      break;
    }
  }
  return result;
}

async function parsePaths(text: string, cwd: string) {
  const files: FileToken[] = [];
  if (text.includes("://") || text.includes("\0")) return;
  // A fresh absolute path can also separate two unquoted names with spaces.
  for (const line of text.matchAll(/[^\r\n]+?(?=[\r\n]|[ \t]\/|$)/gu)) {
    const raw = line[0].trim();
    if (!raw) continue;
    const offset = line.index + line[0].indexOf(raw);
    const whole = await wholeFile(cwd, raw);
    if (whole) {
      files.push({path: whole, start: offset, end: offset + raw.length});
      continue;
    }
    const token =
      /(?:'(?:'\\''|[^'])*'|"(?:\\.|[^"\\])*"|(?:\\.|[^\s\\])+)(?=\s|$)/guy;
    let at = 0;
    while (at < raw.length) {
      token.lastIndex = at;
      const match = token.exec(raw);
      if (!match) return;
      let name = match[0];
      let path = localPath(cwd, name);
      if (!path) return;
      // Finder also supplies unquoted names with spaces. Extend only to a real file.
      if (!/\.[\w-]+['"]?$/u.test(name) && token.lastIndex < raw.length) {
        const rest = raw.slice(at).match(/^.*?\.[\w-]+(?=\s|$)/u)?.[0];
        const longer = rest && (await wholeFile(cwd, rest));
        if (rest && longer) {
          name = rest;
          path = longer;
          token.lastIndex = at + name.length;
        }
      }
      if (!/^(?:['"]|~?\/|\.\.?\/)/u.test(name) && !/\.[\w-]+$/u.test(name)) {
        return;
      }
      files.push({path, start: offset + at, end: offset + token.lastIndex});
      at = token.lastIndex;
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
  const draft: Part[] = [];
  const read = oncePerKey(pictureAt, (path) => path);
  let at = 0;
  for (const {path, start, end} of files) {
    try {
      const info = await stat(path).catch((error: NodeJS.ErrnoException) => {
        if (
          source === "files" ||
          (error.code !== "ENOENT" &&
            error.code !== "ENOTDIR" &&
            error.code !== "ENAMETOOLONG")
        ) {
          throw error;
        }
      });
      // An executable or unresolved dotted command (python3.12) isn't a drop.
      if (
        source === "text" &&
        hasArguments(text, start, end) &&
        (info ? (info.mode & 0o111) !== 0 : !IMAGE_NAME.test(path))
      ) {
        return;
      }
      if (!info?.isFile()) continue;
      const picture = await read(path);
      if (!picture) {
        if (IMAGE_NAME.test(path)) {
          throw new TypeError("Unsupported image format");
        }
        continue;
      }
      if (start > at) draft.push(text.slice(at, start));
      draft.push(picture);
      at = end;
    } catch (cause) {
      throw new PasteError(
        text,
        `Cannot attach ${path}. Check that it is a readable, supported image and paste again.`,
        cause,
      );
    }
  }
  if (!at) return;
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

// A slow History read must not overwrite a later selection.
let copying = Promise.resolve();

export function copyDraft(read: () => Draft | Promise<Draft>) {
  const next = copying.then(read).then(writeDraft);
  copying = next.catch(() => {});
  return next;
}

async function writeDraft(draft: Draft) {
  const copy = oncePerKey(snapshotPath, (picture) => picture.data);
  const pieces = await Promise.all(
    draft.map(async (part) => {
      if (typeof part === "string") return part;
      if (part.type === "paste") return part.text;
      if (part.type === "missing") {
        throw new Error("Cannot copy a missing image.");
      }
      return copy(part);
    }),
  );
  await copyToClipboard(pieces.join(""));
}

export async function* copies(text: string) {
  const read = oncePerKey(readSnapshot, (path) => path);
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
  for await (const copy of copies(text)) {
    parts.push(text.slice(start, copy.start), copy.part);
    start = copy.end;
  }
  if (start) {
    return {text: "", draft: joinDraft(parts, [text.slice(start)])};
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

// Prefer the active Wayland clipboard over a potentially stale X11 selection.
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
      return (await read("text"))?.toString() ?? null;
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

export async function clipboard(
  cwd: string,
): Promise<{text: string; draft?: Draft} | undefined> {
  try {
    return await readClipboard(cwd);
  } catch (cause) {
    if (cause instanceof PasteError) throw cause;
    throw new PasteError(
      "",
      cause instanceof Error ? cause.message : "Cannot paste clipboard.",
      cause,
    );
  }
}

async function readClipboard(cwd: string) {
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
  if (text) return pastedText(text, cwd);
}
