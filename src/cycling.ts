import type {Snapshot} from "./draft.js";
import {end} from "./editing.js";
import type {History, Prompt} from "./history.js";

async function projectPrompts(history: History, signal: AbortSignal) {
  const messages: Prompt[] = [];
  for await (const batch of history.list(false, signal))
    messages.push(...batch);
  return messages.toSorted((a, b) => b.time - a.time);
}

export class Cycling {
  private readonly scan = new AbortController();
  private readonly entries: Promise<Pick<Prompt, "load">[]>;
  readonly original: Snapshot;
  private index = -1;
  readonly project: boolean;

  constructor(
    history: History,
    snapshot: Snapshot,
    project: boolean,
    retry?: Snapshot,
  ) {
    this.original = snapshot;
    this.project = project;
    if (project) {
      this.entries = projectPrompts(history, this.scan.signal);
    } else {
      const entries: Pick<Prompt, "load">[] = history.branch();
      if (retry) entries.unshift({load: () => Promise.resolve(retry.draft)});
      this.entries = Promise.resolve(entries);
    }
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
    if (!entry) return;
    this.index = index;
    const draft = await entry.load();
    if (!this.scan.signal.aborted && this.index === index) {
      return older ? {draft, cursor: 0} : end(draft);
    }
  }

  get finished() {
    return this.scan.signal.aborted;
  }
}
