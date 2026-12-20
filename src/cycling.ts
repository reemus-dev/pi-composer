import type {Snapshot} from "./draft.js";
import {end} from "./editing.js";
import {type History, newest, type Prompt} from "./history.js";

async function directoryPrompts(history: History, signal: AbortSignal) {
  const messages = new Map<string, Prompt>();
  for await (const batch of history.list("directory", signal)) {
    newest(messages, batch);
  }
  return [...messages.values()].toSorted((a, b) => b.time - a.time);
}

export class Cycling {
  private readonly scan = new AbortController();
  private readonly entries: Promise<Pick<Prompt, "load">[]>;
  readonly original: Snapshot;
  private index = -1;
  readonly scope: "branch" | "directory";

  constructor(history: History, snapshot: Snapshot, scope: Cycling["scope"]) {
    this.original = snapshot;
    this.scope = scope;
    this.entries =
      scope === "directory"
        ? directoryPrompts(history, this.scan.signal)
        : Promise.resolve(history.branch());
  }

  stop() {
    this.scan.abort();
  }

  async step(older: boolean) {
    const entries = await this.entries;
    if (this.scan.signal.aborted) return;

    const index = this.index + (older ? 1 : -1);
    if (index < 0) {
      this.stop();
      return this.original;
    }

    const entry = entries[index];
    if (!entry) {
      if (entries.length === 0) this.stop();
      return;
    }

    this.index = index;
    const draft = await entry.load();
    if (!this.scan.signal.aborted && this.index === index) {
      return older && this.scope === "branch" ? {draft, cursor: 0} : end(draft);
    }
  }

  get finished() {
    return this.scan.signal.aborted;
  }
}
