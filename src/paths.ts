import {hash, randomUUID} from "node:crypto";
import {constants, lstatSync, type Stats} from "node:fs";
import {
  lstat,
  mkdir,
  open,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, isAbsolute, join, sep} from "node:path";
import type {Picture} from "./draft.js";
import {escapePattern} from "./text.js";

// ─── Storage ───

export const MAX_IMAGE_BYTES = 50 * 1024 * 1024;

const UID = process.getuid?.();
const TEMP = tmpdir();
const OLD_TEMP = UID === undefined ? TEMP : "/tmp";
/** Holds copies when the system temp directory isn't private to the user. */
const SHARED_ROOT = join(OLD_TEMP, `pi-composer-${UID ?? "local"}`);

// Earlier versions wrote copies here. Copied text can still name them, so they're
// read but never written.
const OLD_ROOT = join(OLD_TEMP, "pi-composer");
const OLD_IMAGES = join(OLD_ROOT, "images");
const OLD_DIRECTORY = join(OLD_IMAGES, String(UID ?? "local"));

function privateToUser(info: Stats) {
  return UID === undefined || (info.uid === UID && (info.mode & 0o077) === 0);
}

function storageRoot() {
  try {
    const info = lstatSync(TEMP);
    if (isAbsolute(TEMP) && info.isDirectory() && privateToUser(info)) {
      return join(TEMP, "pi-composer");
    }
  } catch {
    // An unavailable system temp directory needs the shared fallback too.
  }
  return SHARED_ROOT;
}

const ROOT = storageRoot();
const DIRECTORY = join(ROOT, "images");
const SHARED_DIRECTORY = join(SHARED_ROOT, "images");
const DIRECTORIES = [...new Set([DIRECTORY, SHARED_DIRECTORY, OLD_DIRECTORY])];

const PREFIX = `(?:${DIRECTORIES.map((dir) => escapePattern(join(dir, "copy-"))).join("|")})`;
/** Random folders with shorter digests, from before copies had a fixed folder. */
const LEGACY = `${escapePattern(join(OLD_TEMP, "pi-composer-"))}[a-zA-Z0-9]{6}[/\\\\]copy-`;
/** Matches the path of a copied image in any of these locations. */
export const SNAPSHOT = new RegExp(
  `(?:${PREFIX}([a-f0-9]{64})(?:-\\d+)?|${LEGACY}([a-f0-9]{16}))\\.(png|jpeg|gif|webp|bmp)`,
  "gu",
);

export function temporaryName(path: string) {
  return (
    DIRECTORIES.some((dir) => path.startsWith(dir + sep)) ||
    /[/\\]pi-composer-[a-zA-Z0-9]{6}[/\\](?:image|copy-[a-f0-9]{16})\.(?:png|jpeg|gif|webp|bmp)$/u.test(
      path,
    )
  );
}

/**
 * Checks each component before descending, because a recursive mkdir would
 * follow links in /tmp.
 */
async function checkDirectory(
  mode: "check" | "create",
  directories = [ROOT, DIRECTORY],
) {
  for (const path of directories) {
    if (mode === "create") {
      await mkdir(path, {mode: 0o700}).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "EEXIST") throw error;
      });
    }
    const info = await lstat(path);
    if (!info.isDirectory() || !privateToUser(info)) {
      throw new Error(`Unsafe image directory: ${path}`);
    }
  }
}

// ─── Reading ───

function sameFile(a: Stats, b: Stats) {
  return (
    a.dev === b.dev &&
    a.ino === b.ino &&
    a.size === b.size &&
    a.mtimeMs === b.mtimeMs &&
    a.ctimeMs === b.ctimeMs
  );
}

/** Reads the digest in a copy's name after checking that its folder is private. */
async function snapshotDigest(path: string) {
  const match = path.matchAll(SNAPSHOT).next().value;
  if (match?.[0] !== path) return;

  const dir = dirname(path);
  if (match[2]) {
    await checkDirectory("check", [dir]);
  } else if (dir === SHARED_DIRECTORY) {
    await checkDirectory("check", [SHARED_ROOT, SHARED_DIRECTORY]);
  } else if (dir === OLD_DIRECTORY) {
    await checkDirectory("check", [OLD_ROOT, OLD_IMAGES, OLD_DIRECTORY]);
  } else {
    await checkDirectory("check");
  }

  return match[1] ?? match[2];
}

export async function imageStat(path: string) {
  if (!(await snapshotDigest(path))) return stat(path);

  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || !privateToUser(info)) {
    throw new Error(`Unsafe image copy: ${path}`);
  }
  return info;
}

/** Bounds the allocation even if the file grows while it is being read. */
export async function readImageBytes(path: string, expected: Stats) {
  if (!expected.isFile() || expected.size > MAX_IMAGE_BYTES) return;

  const digest = await snapshotDigest(path);
  const file = await open(
    path,
    constants.O_RDONLY |
      constants.O_NONBLOCK |
      (digest ? constants.O_NOFOLLOW : 0),
  );
  try {
    const info = await file.stat();
    if (!sameFile(info, expected) || !info.isFile()) return;
    if (digest && (info.nlink !== 1 || !privateToUser(info))) return;

    const bytes = Buffer.allocUnsafe(info.size);
    let offset = 0;
    while (offset < bytes.length) {
      const {bytesRead} = await file.read(bytes, offset, bytes.length - offset);
      if (!bytesRead) return;
      offset += bytesRead;
    }

    if (!sameFile(await file.stat(), expected)) return;
    if (digest && !hash("sha256", bytes).startsWith(digest)) return;
    return bytes;
  } finally {
    await file.close();
  }
}

export async function readSnapshot(
  path: string,
  limit = MAX_IMAGE_BYTES,
): Promise<Picture | undefined> {
  const match = path.matchAll(SNAPSHOT).next().value;
  if (match?.[0] !== path) return;

  try {
    const info = await imageStat(path);
    if (info.size > limit) return;
    const bytes = await readImageBytes(path, info);
    if (bytes) {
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

// ─── Writing ───

export async function snapshotPath(picture: Picture): Promise<string> {
  const extension = /^image\/(png|jpeg|gif|webp|bmp)$/u.exec(
    picture.mimeType,
  )?.[1];
  if (!extension) throw new TypeError("Unsupported image format.");

  const bytes = Buffer.from(picture.data, "base64");
  const base = join(DIRECTORY, `copy-${hash("sha256", bytes)}`);
  await checkDirectory("create");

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
        (await readImageBytes(path, info).catch(() => {}))?.equals(bytes)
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
      const original = await readImageBytes(path, info).catch(() => {});
      if (original?.equals(bytes)) return path;
    }
  }

  return snapshotPath(picture);
}
