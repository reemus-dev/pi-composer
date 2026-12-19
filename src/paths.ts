import {hash, randomUUID} from "node:crypto";
import {constants} from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, isAbsolute, join, sep} from "node:path";
import type {Picture} from "./draft.js";
import {escapePattern} from "./text.js";

const UID = process.getuid?.();
const TEMP = UID === undefined ? tmpdir() : "/tmp";
const ROOT = join(TEMP, "pi-composer");
const IMAGES = join(ROOT, "images");
const DIRECTORY = join(IMAGES, String(UID ?? "local"));

const PREFIX = escapePattern(join(DIRECTORY, "copy-"));
const LEGACY = `${escapePattern(join(TEMP, "pi-composer-"))}[a-zA-Z0-9]{6}[/\\\\]copy-`;
export const SNAPSHOT = new RegExp(
  `(?:${PREFIX}([a-f0-9]{64})(?:-\\d+)?|${LEGACY}([a-f0-9]{16}))\\.(png|jpeg|gif|webp|bmp)`,
  "gu",
);

export function temporaryName(path: string) {
  return (
    path.startsWith(DIRECTORY + sep) ||
    /[/\\]pi-composer-[a-zA-Z0-9]{6}[/\\](?:image|copy-[a-f0-9]{16})\.(?:png|jpeg|gif|webp|bmp)$/u.test(
      path,
    )
  );
}

// Check each component before descending: recursive mkdir would follow links in /tmp.
async function checkDirectory(
  create: boolean,
  directories = [ROOT, IMAGES, DIRECTORY],
) {
  for (const path of directories) {
    if (create) {
      await mkdir(path, {mode: 0o700}).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      });
    }
    const info = await lstat(path);
    if (
      !info.isDirectory() ||
      (UID !== undefined && (info.uid !== UID || (info.mode & 0o077) !== 0))
    ) {
      throw new Error(`Unsafe image directory: ${path}`);
    }
  }
}

async function readPrivate(path: string) {
  const file = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.nlink !== 1 ||
      (UID !== undefined && (info.uid !== UID || (info.mode & 0o077) !== 0))
    ) {
      return;
    }
    return await file.readFile();
  } finally {
    await file.close();
  }
}

export async function readSnapshot(path: string): Promise<Picture | undefined> {
  const match = path.matchAll(SNAPSHOT).next().value;
  if (match?.[0] !== path) return;
  try {
    await checkDirectory(false, match[2] ? [dirname(path)] : undefined);
    const bytes = await readPrivate(path);
    const digest = match[1] ?? match[2];
    if (bytes && digest && hash("sha256", bytes).startsWith(digest)) {
      return {
        type: "image",
        path,
        data: bytes.toString("base64"),
        mimeType: `image/${match[3]}`,
      };
    }
  } catch {
    // Removed, inaccessible and substituted copies are all missing references.
  }
}

export async function snapshotPath(picture: Picture): Promise<string> {
  const extension = /^image\/(png|jpeg|gif|webp|bmp)$/u.exec(
    picture.mimeType,
  )?.[1];
  if (!extension) throw new TypeError("Unsupported image format.");
  const bytes = Buffer.from(picture.data, "base64");
  const base = join(DIRECTORY, `copy-${hash("sha256", bytes)}`);
  await checkDirectory(true);
  // Leave a changed copy alone. Its old references must still resolve as missing.
  for (let index = 0; index < 100; index++) {
    const path = `${base}${index ? `-${index}` : ""}.${extension}`;
    const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (info) {
      if (
        info.isFile() &&
        info.size === bytes.length &&
        (await readPrivate(path).catch(() => {}))?.equals(bytes)
      ) {
        return path;
      }
      continue;
    }
    // Publish complete bytes atomically, including during simultaneous copies.
    const staging = join(DIRECTORY, randomUUID());
    await writeFile(staging, bytes, {mode: 0o600, flag: "wx"});
    try {
      await rename(staging, path);
    } catch (error) {
      await unlink(staging);
      throw error;
    }
    return path;
  }
  throw new Error("Cannot find a safe image path.");
}

export async function imagePath(picture: Picture): Promise<string> {
  const {path, data} = picture;
  if (path && isAbsolute(path) && !temporaryName(path)) {
    const bytes = Buffer.from(data, "base64");
    const info = await stat(path).catch(() => {});
    if (info?.isFile() && info.size === bytes.length) {
      const original = await readFile(path).catch(() => {});
      if (original?.equals(bytes)) return path;
    }
  }
  return snapshotPath(picture);
}
