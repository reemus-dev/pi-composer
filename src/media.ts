import {execFile} from "node:child_process";
import {mkdtemp, readFile, stat, writeFile} from "node:fs/promises";
import {homedir, tmpdir} from "node:os";
import {isAbsolute, join, resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {
  convertToPng,
  detectSupportedImageMimeTypeFromFile,
} from "@earendil-works/pi-coding-agent";
import {getNativeClipboard, type NativeClipboard} from "@earendil-works/pi-tui";
import type {Draft, Part, Picture} from "./draft.js";

export {preview} from "./preview.js";

const IMAGE_NAME = /\.(?:png|jpe?g|webp|gif|bmp)$/iu;
type FileToken = {path: string; start: number; end: number};

function localPath(cwd: string, name: string) {
  return name.startsWith("~/")
    ? resolve(homedir(), name.slice(2))
    : resolve(cwd, name);
}

async function parsePaths(text: string, cwd: string) {
  const files: FileToken[] = [];
  if (text.includes("://") || text.includes("\0")) return;
  // A fresh absolute path can also separate two unquoted names with spaces.
  for (const line of text.matchAll(/[^\r\n]+?(?=[\r\n]|[ \t]\/|$)/gu)) {
    const raw = line[0].trim();
    if (!raw) continue;
    const offset = line.index + line[0].indexOf(raw);
    const path = localPath(cwd, raw);
    if (/[\s'"\\]/u.test(raw) && (await stat(path).catch(() => {}))) {
      files.push({path, start: offset, end: offset + raw.length});
      continue;
    }

    // Terminal drops commonly quote a path or escape its spaces with backslashes.
    const token = /(?:'([^']+)'|"([^"]+)"|(?:\\.|[^\s'"\\])+)(?=\s|$)/guy;
    let at = 0;
    while (at < raw.length) {
      token.lastIndex = at;
      const match = token.exec(raw);
      if (!match) return;
      const name =
        match[1] ??
        match[2] ??
        match[0].replaceAll(/\\([\s'"()\\$&;#])/gu, "$1");
      if (
        !isAbsolute(name) &&
        !/^(?:~|\.\.?)\//u.test(name) &&
        !/\.[\w-]+$/u.test(name)
      )
        return;
      files.push({
        path: localPath(cwd, name),
        start: offset + at,
        end: offset + token.lastIndex,
      });
      at = token.lastIndex;
      while (at < raw.length && /\s/u.test(raw.charAt(at))) at++;
    }
  }
  return files;
}

async function capture(
  text: string,
  files: FileToken[],
): Promise<Draft | undefined> {
  const draft: Part[] = [];
  let at = 0;
  for (const {path, start, end} of files) {
    try {
      const info = await stat(path);
      if (!info.isFile()) continue;
      const mimeType = await detectSupportedImageMimeTypeFromFile(path);
      if (!mimeType) {
        if (IMAGE_NAME.test(path))
          throw new TypeError("Unsupported image format");
        // An executable followed by a path looks like a command, not a drop.
        if (
          start === 0 &&
          (info.mode & 0o111) !== 0 &&
          /[ \t]/u.test(text.charAt(end))
        )
          return;
        continue;
      }
      const data = await readFile(path, "base64");
      if (start > at) draft.push(text.slice(at, start));
      draft.push({type: "image", data, mimeType, path});
      at = end;
    } catch (cause) {
      // An unresolved dotted token may be a command (e.g. python3.12).
      if (!IMAGE_NAME.test(path)) return;
      throw new Error(
        `Cannot attach ${path}. Check that it is a readable, supported image and paste again.`,
        {cause},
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
  )
    return;
  const files = await parsePaths(text, cwd);
  if (files) return capture(text, files);
}

// ─── Clipboard ───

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
  const read = (type: string) =>
    pasteCommand("wl-paste", "--no-newline", "--type", type);
  return {
    async getFilePaths() {
      if (!types.includes("text/uri-list")) return null;
      const urls = (await read("text/uri-list"))
        ?.toString()
        .split(/\r?\n/u)
        .filter(Boolean);
      if (urls?.every((url) => url.startsWith("file://")))
        return urls.map((url) => fileURLToPath(url));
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
  if (data.startsWith("iVBORw0KGgo"))
    return {type: "image", data, mimeType: "image/png"};
  const png = await convertToPng(data, "application/octet-stream");
  if (!png)
    throw new TypeError(
      "Cannot read clipboard image. Save it as a PNG and paste its path.",
    );
  return {type: "image", ...png};
}

function unavailable(): never {
  throw new Error(
    "Clipboard unavailable. Paste text or drop image paths in the editor.",
  );
}

export async function clipboard(
  cwd: string,
): Promise<{text: string; draft?: Draft} | undefined> {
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
    return {text: raw, draft: await capture(raw, files)};
  }
  const bytes = await native?.getImage().catch(unavailable);
  if (bytes) {
    if (bytes.length === 0) unavailable();
    return {text: "", draft: [await pixels(bytes)]};
  }
  let text = await native?.getText().catch(unavailable);
  if (text === undefined && process.platform === "darwin")
    text = (await pasteCommand("pbpaste"))?.toString();
  if (text === undefined) unavailable();
  if (text) return {text, draft: await pastedPaths(text, cwd)};
}

// ─── Submission ───

export async function imagePath(picture: Picture): Promise<string> {
  const {path, data, mimeType} = picture;
  const bytes = Buffer.from(data, "base64");
  if (path && isAbsolute(path)) {
    const info = await stat(path).catch(() => {});
    if (info?.isFile() && info.size === bytes.length) {
      const original = await readFile(path).catch(() => {});
      if (original?.equals(bytes)) return path;
    }
  }
  const extension =
    /^image\/(png|jpeg|gif|webp|bmp)$/u.exec(mimeType)?.[1] ?? "bin";
  const directory = await mkdtemp(join(tmpdir(), "pi-composer-"));
  const file = join(directory, `image.${extension}`);
  await writeFile(file, bytes, {mode: 0o600, flag: "wx"});
  return file;
}
