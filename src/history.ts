import {hash} from "node:crypto";
import {createReadStream} from "node:fs";
import {open, readdir, realpath, stat} from "node:fs/promises";
import {basename, dirname, isAbsolute, join, resolve} from "node:path";
import {
  type ExtensionContext,
  getAgentDir,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import {type Draft, type Picture, plain} from "./draft.js";
import {recorded} from "./message.js";

export type Prompt = {
  id: string;
  text: string;
  time: number;
  project: string;
  images: number;
  load: () => Promise<Draft>;
};

type Session = {id: string; project: string};

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parse(line: Buffer): unknown {
  try {
    return JSON.parse(line.toString());
  } catch {
    // A writer may still be appending the last entry.
    return undefined;
  }
}

function user(entry: unknown) {
  if (!object(entry) || entry.type !== "message" || !object(entry.message))
    return;
  const {role, content, timestamp} = entry.message;
  if (role !== "user") return;
  const time =
    typeof timestamp === "number"
      ? timestamp
      : Date.parse(String(entry.timestamp));
  if (!Number.isFinite(time)) return;

  const images: Picture[] = [];
  let text = "";
  if (typeof content === "string") text = content;
  else if (Array.isArray(content)) {
    for (const part of content) {
      if (!object(part)) return;
      if (part.type === "text" && typeof part.text === "string")
        text += part.text;
      else if (part.type === "image") {
        const {data, mimeType} = part;
        const valid = typeof mimeType === "string" && typeof data === "string";
        images.push({
          type: "image",
          data: valid ? data : "",
          mimeType: valid ? mimeType : "",
        });
      } else return;
    }
  } else return;

  if (
    /^\s*<(?:subagent(?:[-_]\w+)?|system-reminder|task-notification)(?:\s|>)/u.test(
      text,
    )
  )
    return;
  const id = typeof entry.id === "string" ? entry.id : undefined;
  return {id, time, images: images.length, draft: recorded(text, images)};
}

function prompt(
  session: Session,
  id: string,
  message: NonNullable<ReturnType<typeof user>>,
  load: Prompt["load"],
): Prompt {
  return {
    id: `${session.id}:${id}`,
    text: plain(message.draft),
    time: message.time,
    project: session.project,
    images: message.images,
    load,
  };
}

function ready(draft: Draft) {
  return () => Promise.resolve(draft);
}

// Retain only a byte range and fingerprint for saved attachments. A rewritten
// file must never substitute another message's pixels, even for identical text.
function deferred(
  path: string,
  offset: number,
  length: number,
  fingerprint: string,
) {
  return async () => {
    const file = await open(path, "r");
    try {
      const line = Buffer.alloc(length);
      const {bytesRead} = await file.read(line, 0, length, offset);
      if (bytesRead === length && hash("sha256", line) === fingerprint) {
        const message = user(parse(line));
        if (message) return message.draft;
      }
      throw new Error(
        "The saved message changed. Reopen history to refresh it.",
      );
    } finally {
      await file.close();
    }
  };
}

async function* lines(path: string, signal: AbortSignal) {
  const parts: Buffer[] = [];
  try {
    for await (const chunk of createReadStream(path, {signal})) {
      if (!Buffer.isBuffer(chunk)) continue;
      let start = 0;
      for (
        let end = chunk.indexOf(10);
        end !== -1;
        end = chunk.indexOf(10, start)
      ) {
        const tail = chunk.subarray(start, end);
        yield parts.length === 0 ? tail : Buffer.concat([...parts, tail]);
        parts.length = 0;
        start = end + 1;
      }
      if (start < chunk.length) parts.push(chunk.subarray(start));
    }
    if (parts.length > 0) yield Buffer.concat(parts);
  } catch (error) {
    // A session can disappear or become unreadable during discovery.
    if (!signal.aborted && !(object(error) && typeof error.code === "string"))
      throw error;
  }
}

async function checkout(cwd: string) {
  const path = await realpath(cwd).catch(() => resolve(cwd));
  for (let dir = path; ; dir = dirname(dir)) {
    // A linked worktree has a .git file, not a directory.
    if (await stat(join(dir, ".git")).catch(() => {})) return dir;
    if (dir === dirname(dir)) return path;
  }
}

async function savedSession(
  header: unknown,
  current: string,
  projects: Map<string, string>,
  scope: string | undefined,
): Promise<Session | undefined> {
  if (
    !object(header) ||
    header.type !== "session" ||
    typeof header.id !== "string" ||
    header.id === current ||
    typeof header.cwd !== "string" ||
    !isAbsolute(header.cwd)
  )
    return;
  const project = projects.get(header.cwd) ?? (await checkout(header.cwd));
  projects.set(header.cwd, project);
  if (scope !== undefined && project !== scope) return;
  return {id: header.id, project: basename(project)};
}

async function* files(dir: string, signal: AbortSignal) {
  const root = dir || join(getAgentDir(), "sessions");
  const dirs = [root];
  if (!dir || /^--.*--$/u.test(basename(dir))) {
    const parent = dir ? dirname(dir) : root;
    for (const entry of await readdir(parent, {withFileTypes: true}).catch(
      () => [],
    )) {
      const path = join(parent, entry.name);
      if (entry.isDirectory() && path !== root && /^--.*--$/u.test(entry.name))
        dirs.push(path);
    }
  }
  for (const folder of dirs) {
    if (signal.aborted) return;
    const names = await readdir(folder, {withFileTypes: true}).catch(() => []);
    for (const entry of names.toReversed()) {
      if (signal.aborted) return;
      if (entry.isFile() && entry.name.endsWith(".jsonl"))
        yield join(folder, entry.name);
    }
  }
}

export class History {
  private readonly ctx: ExtensionContext;

  constructor(ctx: ExtensionContext) {
    this.ctx = ctx;
  }

  private live(entry: SessionEntry, cwd = this.ctx.cwd) {
    const message = user(entry);
    if (!message) return;
    const manager = this.ctx.sessionManager;
    const session = {
      id: manager.getSessionId(),
      project: basename(cwd),
    };
    return prompt(session, entry.id, message, ready(message.draft));
  }

  entry(id: string) {
    const entry = this.ctx.sessionManager.getEntry(id);
    return entry && this.live(entry);
  }

  branch() {
    return this.ctx.sessionManager
      .getBranch()
      .toReversed()
      .flatMap((entry) => this.live(entry) ?? []);
  }

  async *list(all: boolean, signal: AbortSignal): AsyncIterable<Prompt[]> {
    if (signal.aborted) return;
    const manager = this.ctx.sessionManager;
    const root = await checkout(this.ctx.cwd);
    if (signal.aborted) return;
    const live = manager
      .getEntries()
      .toReversed()
      .flatMap((entry) => this.live(entry, root) ?? []);
    if (live.length > 0) yield live;
    if (signal.aborted) return;

    const projects = new Map([[this.ctx.cwd, root]]);
    for await (const path of files(manager.getSessionDir(), signal)) {
      if (path === manager.getSessionFile()) continue;
      let session: Session | undefined;
      let offset = 0;
      const batch: Prompt[] = [];
      for await (const line of lines(path, signal)) {
        if (signal.aborted) return;
        const start = offset;
        offset += line.length + 1;
        if (!session) {
          session = await savedSession(
            parse(line),
            manager.getSessionId(),
            projects,
            all ? undefined : root,
          );
          if (!session) break;
          continue;
        }
        if (!line.includes('"user"')) continue;
        const message = user(parse(line));
        if (!message) continue;
        const load =
          message.images === 0
            ? ready(message.draft)
            : deferred(path, start, line.length, hash("sha256", line));
        batch.push(prompt(session, message.id ?? `@${start}`, message, load));
        if (batch.length === 50) yield batch.splice(0).toReversed();
      }
      if (signal.aborted) return;
      if (batch.length > 0) yield batch.toReversed();
    }
  }
}
