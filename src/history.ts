import {hash} from "node:crypto";
import {createReadStream} from "node:fs";
import {open, readdir, realpath, stat} from "node:fs/promises";
import {basename, dirname, isAbsolute, join, resolve} from "node:path";
import {
  type ExtensionAPI,
  type ExtensionContext,
  getAgentDir,
  type SessionEntry,
} from "@earendil-works/pi-coding-agent";
import {
  type Draft,
  join as joinDraft,
  type Part,
  type Picture,
  plain,
} from "./draft.js";
import {recorded, type Submissions} from "./message.js";

export type Prompt = {
  key: string;
  text: string;
  time: number;
  project: string;
  images: number;
  load: () => Promise<Draft>;
};

type Session = {id: string; cwd: string; project: string};
type Scope = "directory" | "project" | "all";

/**
 * Adds a batch and returns the prompts that are now the newest for their key.
 *
 * Batches can arrive out of timestamp order, even within one session file.
 */
export function newest(prompts: Map<string, Prompt>, batch: Prompt[]) {
  for (const item of batch) {
    const previous = prompts.get(item.key);
    if (previous && previous.time >= item.time) continue;
    prompts.set(item.key, item);
  }
  return batch.filter((item) => prompts.get(item.key) === item);
}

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

// ─── Saved invocations ───

const INVOCATION = "pi-composer:invocation";

/**
 * Stores only the words around the chips, because Pi owns the actual image
 * blocks.
 */
export function saveInvocation(
  pi: ExtensionAPI,
  draft: Draft,
  time: number,
  text: string,
) {
  if (!plain(draft, "expanded").trimStart().startsWith("/")) return;

  const parts: string[] = [];
  let run = "";
  for (const part of draft) {
    if (typeof part === "string") {
      run += part;
    } else if (part.type === "paste") {
      run += part.text;
    } else {
      parts.push(run);
      run = "";
    }
  }

  parts.push(run);
  pi.appendEntry(INVOCATION, {time, digest: hash("sha256", text), parts});
}

/** Restores the invocation saved just before `entry`, if it still matches. */
function original(
  parent: unknown,
  entry: Record<string, unknown>,
  time: number,
  text: string,
  draft: Draft,
): Draft | undefined {
  if (
    !object(parent) ||
    parent.type !== "custom" ||
    parent.customType !== INVOCATION ||
    parent.id !== entry.parentId
  ) {
    return;
  }

  const {data} = parent;
  if (
    !object(data) ||
    data.time !== time ||
    data.digest !== hash("sha256", text) ||
    !Array.isArray(data.parts)
  ) {
    return;
  }

  const words: unknown[] = data.parts;
  const chips = draft.filter((part) => typeof part !== "string");
  if (words.length !== chips.length + 1) return;

  const parts: Part[] = [];
  for (const [i, word] of words.entries()) {
    if (typeof word !== "string") return;
    parts.push(word);
    const chip = chips[i];
    if (chip) parts.push(chip);
  }

  return joinDraft(parts);
}

// ─── User messages ───

function userContent(content: unknown) {
  const images: Picture[] = [];
  let text = "";

  if (typeof content === "string") {
    text = content;
  } else if (Array.isArray(content)) {
    for (const part of content) {
      if (!object(part)) return;
      if (part.type === "text" && typeof part.text === "string") {
        text += part.text;
      } else if (part.type === "image") {
        const {data, mimeType} = part;
        const valid = typeof mimeType === "string" && typeof data === "string";
        images.push({
          type: "image",
          data: valid ? data : "",
          mimeType: valid ? mimeType : "",
        });
      } else {
        return;
      }
    }
  } else {
    return;
  }

  return {text, images};
}

function user(entry: unknown, parent?: unknown) {
  if (!object(entry) || entry.type !== "message" || !object(entry.message)) {
    return;
  }

  const {role, content, timestamp} = entry.message;
  if (role !== "user") return;

  const time =
    typeof timestamp === "number"
      ? timestamp
      : Date.parse(String(entry.timestamp));
  if (!Number.isFinite(time)) return;

  const parts = userContent(content);
  if (!parts) return;
  const {text, images} = parts;

  const saved = recorded(text, images);
  const draft = original(parent, entry, time, text, saved);
  if (
    !draft &&
    /^\s*<(?:subagent(?:[-_]\w+)?|system-reminder|task-notification)(?:\s|>)/u.test(
      text,
    )
  ) {
    return;
  }

  const id = typeof entry.id === "string" ? entry.id : undefined;
  return {id, time, images: images.length, draft: draft ?? saved};
}

function promptKey(session: Session, id: string, draft: Draft) {
  // Include chip position and saved pixels, not generated paths or labels.
  // Unresolved attachments have no reliable identity across messages.
  const parts = draft.map((part) => {
    if (typeof part === "string") return part;
    if (part.type === "image") {
      return [part.mimeType, hash("sha256", part.data)];
    }
    return [session.id, id];
  });

  return hash("sha256", JSON.stringify([session.cwd, parts]));
}

function prompt(
  session: Session,
  id: string,
  message: {draft: Draft; time: number; images: number},
  load: Prompt["load"],
): Prompt {
  return {
    key: promptKey(session, id, message.draft),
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

/**
 * Loads a saved message again when it's needed, so only its byte range and
 * fingerprint stay in memory.
 *
 * The fingerprint stops a rewritten file from substituting another message's
 * pixels, even for identical text.
 */
function deferred(
  path: string,
  offset: number,
  length: number,
  fingerprint: string,
  parent: unknown,
) {
  return async () => {
    const file = await open(path, "r");
    try {
      const line = Buffer.alloc(length);
      const {bytesRead} = await file.read(line, 0, length, offset);
      if (bytesRead === length && hash("sha256", line) === fingerprint) {
        const message = user(parse(line), parent);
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

// ─── Session files ───

type Header = {id: string; cwd: string};

type Saved = {
  stamp: string;
  header: Header;
  contents?: {project: string; batches: Prompt[][]};
};

type SessionFile = {
  path: string;
  stamp: string;
  prefix?: Buffer;
  size: number;
  cached?: Saved;
};

async function* chunks({path, prefix, size}: SessionFile, signal: AbortSignal) {
  if (prefix) yield prefix;
  const start = prefix?.length ?? 0;
  if (start < size) {
    yield* createReadStream(path, {signal, start, highWaterMark: 512 * 1024});
  }
}

async function* lines(file: SessionFile, signal: AbortSignal) {
  const parts: Buffer[] = [];
  for await (const chunk of chunks(file, signal)) {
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
}

async function checkout(cwd: string) {
  const path = await realpath(cwd).catch(() => resolve(cwd));
  for (let dir = path; ; dir = dirname(dir)) {
    // A linked worktree has a .git file, not a directory.
    if (await stat(join(dir, ".git")).catch(() => {})) return dir;
    if (dir === dirname(dir)) return path;
  }
}

async function* readSession(
  file: SessionFile,
  signal: AbortSignal,
  identify: (header: Header) => Promise<Session | undefined>,
  saved: Map<string, Saved>,
) {
  const {path, stamp, cached} = file;

  // Checkout membership can change independently of the session file.
  if (cached) {
    const current = await identify(cached.header);
    if (!current) return;
    if (cached.contents?.project === current.project) {
      yield* cached.contents.batches;
      return;
    }
  }

  const batches: Prompt[][] = [];
  let session: Session | undefined;
  let offset = 0;
  const batch: Prompt[] = [];
  let invocation: unknown;

  for await (const line of lines(file, signal)) {
    if (signal.aborted) return;
    const start = offset;
    offset += line.length + 1;

    if (!session) {
      const header = sessionHeader(parse(line));
      if (!header) return;
      session = await identify(header);
      saved.set(path, {stamp, header});
      if (!session) return;
      continue;
    }

    if (!line.includes('"user"') && !line.includes(INVOCATION)) continue;

    const entry = parse(line);
    const parent = invocation;
    invocation = invocationEntry(entry);

    const message = user(entry, parent);
    if (!message) continue;

    const load =
      message.images === 0
        ? ready(message.draft)
        : deferred(path, start, line.length, hash("sha256", line), parent);
    batch.push(prompt(session, message.id ?? `@${start}`, message, load));

    if (batch.length === 50) {
      const full = batch.splice(0).toReversed();
      batches.push(full);
      yield full;
    }
  }

  if (batch.length > 0) {
    const last = batch.toReversed();
    batches.push(last);
    yield last;
  }

  // Never publish a partial session if the picker changes scope mid-read.
  if (session && !signal.aborted) {
    const {id, cwd, project} = session;
    saved.set(path, {stamp, header: {id, cwd}, contents: {project, batches}});
  }
}

function invocationEntry(entry: unknown) {
  return object(entry) && entry.customType === INVOCATION ? entry : undefined;
}

function sessionHeader(header: unknown): Header | undefined {
  if (
    !object(header) ||
    header.type !== "session" ||
    typeof header.id !== "string" ||
    typeof header.cwd !== "string" ||
    !isAbsolute(header.cwd)
  ) {
    return;
  }
  return {id: header.id, cwd: header.cwd};
}

async function savedSession(
  header: Header,
  current: string,
  projects: Map<string, string>,
  scope: string | undefined,
): Promise<Session | undefined> {
  if (header.id === current) return;

  const project = projects.get(header.cwd) ?? (await checkout(header.cwd));
  projects.set(header.cwd, project);
  if (scope !== undefined && project !== scope) return;
  return {...header, project: basename(project)};
}

async function sessionFile(
  path: string,
  saved: Map<string, Saved>,
): Promise<SessionFile | undefined> {
  const info = await stat(path, {bigint: true});
  if (!info.isFile()) return;

  const stamp = `${info.ino}:${info.size}:${info.ctimeNs}:${info.mtimeNs}`;
  const cached = saved.get(path);
  const size = Number(info.size);
  if (cached?.stamp === stamp) return {path, stamp, size, cached};

  // Read enough for the header in parallel. Don't stream other projects.
  const file = await open(path, "r");
  try {
    const {buffer, bytesRead} = await file.read(
      Buffer.alloc(Math.min(size, 16 * 1024)),
    );
    return {path, stamp, size, prefix: buffer.subarray(0, bytesRead)};
  } finally {
    await file.close();
  }
}

async function* files(
  dir: string,
  scope: Scope,
  signal: AbortSignal,
  saved: Map<string, Saved>,
) {
  const root = dir || join(getAgentDir(), "sessions");
  const dirs = [root];

  if (!dir || (scope !== "directory" && /^--.*--$/u.test(basename(dir)))) {
    const parent = dir ? dirname(dir) : root;
    for (const entry of await readdir(parent, {withFileTypes: true}).catch(
      () => [],
    )) {
      const path = join(parent, entry.name);
      if (
        entry.isDirectory() &&
        path !== root &&
        /^--.*--$/u.test(entry.name)
      ) {
        dirs.push(path);
      }
    }
  }

  for (const folder of dirs) {
    if (signal.aborted) return;

    const names = await readdir(folder, {withFileTypes: true}).catch(() => []);
    const paths = names
      .toReversed()
      .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"));

    for (let i = 0; i < paths.length; i += 32) {
      if (signal.aborted) return;
      const group = paths
        .slice(i, i + 32)
        .map((entry) =>
          sessionFile(join(folder, entry.name), saved).catch(() => {}),
        );

      for (const file of await Promise.all(group)) {
        if (signal.aborted) return;
        if (file) yield file;
      }
    }
  }
}

// ─── Prompt history ───

type Recent = {
  draft: Draft;
  prompt: Prompt;
  command: boolean;
  echoes: string[];
};

export class History {
  private readonly saved = new Map<string, Saved>();
  readonly recent: Recent[] = [];

  constructor(
    private readonly ctx: ExtensionContext,
    private readonly submissions: Submissions,
  ) {}

  /**
   * Keeps a short, session-local history outside the recorded branch, because
   * Pi reports submitted input before authentication, but not a failed
   * preflight.
   */
  remember(draft: Draft, command: boolean, submitted: string) {
    const session = {
      id: this.ctx.sessionManager.getSessionId(),
      cwd: this.ctx.cwd,
      project: basename(this.ctx.cwd),
    };

    const parts = draft.map((part) =>
      typeof part !== "string" && part.type === "paste" ? part.text : part,
    );
    const images = new Set(
      parts.flatMap((part) =>
        typeof part !== "string" && part.type === "image" ? [part.data] : [],
      ),
    );

    const item = prompt(
      session,
      "",
      {
        draft: joinDraft(parts),
        time: Date.now(),
        images: images.size,
      },
      ready(draft),
    );

    // Each send uses fresh paths. Keep just the text keys with the retained draft.
    const duplicate = this.recent.findIndex(
      (entry) => entry.prompt.key === item.key,
    );
    const previous =
      duplicate < 0 ? undefined : this.recent.splice(duplicate, 1)[0];
    const echoes = previous?.echoes ?? [];
    if (!command && item.images && submitted.startsWith("/")) {
      echoes.push(promptKey(session, "", [submitted]));
    }
    this.recent.unshift({draft, prompt: item, command, echoes});
    if (this.recent.length > 20) this.recent.pop();
  }

  recorded(delivered: Draft) {
    const text = delivered.every((part) => typeof part === "string")
      ? delivered.join("").trim()
      : undefined;

    const index = this.recent.findIndex(
      ({draft, command, prompt: item}) =>
        !command &&
        (draft === delivered ||
          (item.images === 0 && item.text.trim() === text)),
    );
    if (index !== -1) this.recent.splice(index, 1);
  }

  private live(entry: SessionEntry, cwd = this.ctx.cwd) {
    if (entry.type !== "message" || entry.message.role !== "user") return;

    const manager = this.ctx.sessionManager;
    const message = user(
      entry,
      entry.parentId ? manager.getEntry(entry.parentId) : undefined,
    );
    if (!message) return;

    const session = {
      id: manager.getSessionId(),
      cwd: this.ctx.cwd,
      project: basename(cwd),
    };
    return prompt(session, entry.id, message, ready(message.draft));
  }

  entry(id: string) {
    const entry = this.ctx.sessionManager.getEntry(id);
    return entry && this.live(entry);
  }

  private cyclingPrompts(scope: "branch" | "directory", items: Prompt[]) {
    const recent = this.recent.filter(
      (entry) => scope === "branch" || !entry.command,
    );
    // Match oldest first so later literal submissions of the same text survive.
    const echoes = new Set(recent.flatMap((entry) => entry.echoes));
    const others = items.filter((item) => !echoes.delete(item.key));
    return [...recent.map((entry) => entry.prompt), ...others.toReversed()];
  }

  branch() {
    const branch = this.ctx.sessionManager
      .getBranch()
      .flatMap((entry) => this.live(entry) ?? []);

    return newest(new Map(), this.cyclingPrompts("branch", branch)).toSorted(
      (a, b) => b.time - a.time,
    );
  }

  async *list(scope: Scope, signal: AbortSignal): AsyncIterable<Prompt[]> {
    if (signal.aborted) return;

    const all = scope === "all";
    const manager = this.ctx.sessionManager;
    const root = await checkout(this.ctx.cwd);
    if (signal.aborted) return;

    const session = {
      id: manager.getSessionId(),
      cwd: this.ctx.cwd,
      project: basename(root),
    };

    const queued = this.submissions
      .queued()
      .map((item) => prompt(session, "", item, ready(item.draft)));
    const live = manager
      .getEntries()
      .flatMap((entry) => this.live(entry, root) ?? []);

    if (scope === "directory") {
      yield this.cyclingPrompts(scope, [...live, ...queued]);
    } else {
      if (queued.length > 0) yield queued;
      if (live.length > 0) yield live.toReversed();
    }
    if (signal.aborted) return;

    const projects = new Map([[this.ctx.cwd, root]]);
    const seen = new Set<string>();

    const sessionFor = async (header: Header) => {
      if (scope === "directory" && header.cwd !== this.ctx.cwd) return;
      return savedSession(
        header,
        manager.getSessionId(),
        projects,
        all ? undefined : root,
      );
    };

    for await (const file of files(
      manager.getSessionDir(),
      scope,
      signal,
      this.saved,
    )) {
      if (file.path === manager.getSessionFile()) continue;
      seen.add(file.path);

      try {
        for await (const batch of readSession(
          file,
          signal,
          sessionFor,
          this.saved,
        )) {
          if (signal.aborted) return;
          yield batch;
        }
      } catch (error) {
        if (signal.aborted) return;
        this.saved.delete(file.path);
        // A session can disappear or become unreadable during discovery.
        if (!(object(error) && typeof error.code === "string")) throw error;
      }
    }

    if (scope !== "directory" && !signal.aborted) {
      for (const path of this.saved.keys()) {
        if (!seen.has(path)) this.saved.delete(path);
      }
    }
  }
}
