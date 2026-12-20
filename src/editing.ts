import {
  type Draft,
  join,
  longPaste,
  plain,
  replace,
  size,
  slice,
  type Snapshot,
} from "./draft.js";
import {graphemes, words} from "./text.js";

type Movement = "char" | "word" | "line";
type Change = "typing" | "killLeft" | "killRight" | "yank";
type State = Snapshot & {stash?: Snapshot};

export function end(draft: Draft): Snapshot {
  return {draft, cursor: size(draft)};
}

export function append(current: Draft, extra: Draft) {
  return current.length > 0 ? join(current, ["\n\n"], extra) : extra;
}

function isImage(part: Draft[number] | undefined) {
  return typeof part !== "string" && part?.type === "image";
}

function wordBoundary(text: string, backwards: boolean) {
  const spans = words.segment(text);
  let at = backwards ? text.length : 0;
  while (at >= 0 && at <= text.length) {
    const span = spans.containing(backwards ? at - 1 : at);
    if (!span) break;
    at = backwards ? span.index : span.index + span.segment.length;
    if (span.segment.trim()) break;
  }
  return at;
}

function lineBoundary(text: string, backwards: boolean) {
  if (backwards) return text.lastIndexOf("\n") + 1;
  const next = text.indexOf("\n");
  if (next < 0) return text.length;
  return text[next - 1] === "\r" ? next - 1 : next;
}

export class Editing {
  current: State = {draft: [], cursor: 0};
  private readonly undoStates: State[] = [];
  private readonly kills: Draft[] = [];
  /** Kind of the last edit. Repeated edits of one kind share an Undo step. */
  private last?: Change;
  private yankIndex = 0;
  /** Long paste that pasting again expands. */
  private repeat?: string;

  get cleared() {
    const previous = this.undoStates.at(-1);
    return (
      this.current.draft.length === 0 &&
      previous !== undefined &&
      previous.draft.length > 0 &&
      this.current.stash === previous.stash
    );
  }

  get canUndo() {
    return this.undoStates.length > 0;
  }

  get canExpand() {
    return this.repeat !== undefined;
  }

  dismiss() {
    this.repeat = undefined;
  }

  private save(before: State) {
    this.undoStates.push(before);
    if (this.undoStates.length > 200) this.undoStates.shift();
  }

  apply(next: Snapshot, action?: Change) {
    const {stash} = this.current;
    if (!action || this.last !== action) this.save(this.current);
    this.last = action;
    this.current = {...next, stash};
    this.dismiss();
  }

  reset(draft: Draft = []) {
    this.current = {...end(draft), stash: this.current.stash};
    this.undoStates.length = 0;
    this.last = undefined;
    this.dismiss();
  }

  browse(s: Snapshot, original: Snapshot) {
    const saved = this.undoStates.at(-1);
    if (s === original) {
      if (saved === original) this.undoStates.pop();
    } else if (saved !== original) {
      // The cursor may have moved while the first history entry loaded.
      this.save(original);
    }
    this.current = {...s, stash: this.current.stash};
    this.last = undefined;
    this.dismiss();
  }

  toggleStash() {
    const {draft, cursor, stash, selected} = this.current;
    if (!stash && draft.length === 0) return;

    this.save(this.current);
    if (stash) {
      this.current =
        draft.length > 0
          ? {draft: append(draft, stash.draft), cursor, selected}
          : stash;
    } else {
      this.current = {draft: [], cursor: 0, stash: {draft, cursor, selected}};
    }

    this.last = undefined;
    this.dismiss();
  }

  undoEdit() {
    const restored = this.undoStates.pop();
    if (restored) this.current = restored;
    this.last = undefined;
    this.dismiss();
  }

  move(cursor: number) {
    const part = slice(this.current.draft, cursor, cursor + 1)[0];
    const selected = part !== undefined && typeof part !== "string";
    this.current = {...this.current, cursor, selected};
    this.last = undefined;
    this.dismiss();
  }

  boundary(kind: Movement, backwards: boolean) {
    const {draft, cursor} = this.current;
    if (kind === "line") {
      const text = draft
        .map((p) => (typeof p === "string" ? p : "\uFFFC"))
        .join("");
      if (backwards) return lineBoundary(text.slice(0, cursor), true);
      return cursor + lineBoundary(text.slice(cursor), false);
    }

    const adjacent = backwards
      ? slice(draft, 0, cursor).at(-1)
      : slice(draft, cursor)[0];
    if (adjacent === undefined) return cursor;
    if (typeof adjacent !== "string") return cursor + (backwards ? -1 : 1);
    const base = backwards ? cursor - adjacent.length : cursor;
    if (kind === "word") return base + wordBoundary(adjacent, backwards);

    const spans = graphemes.segment(adjacent);
    if (backwards) {
      return base + (spans.containing(adjacent.length - 1)?.index ?? 0);
    }
    return base + (spans.containing(0)?.segment.length ?? 0);
  }

  jump(value: string, backwards: boolean) {
    const {draft, cursor} = this.current;
    let at = 0;
    let target = cursor;

    for (const part of draft) {
      if (typeof part !== "string") {
        at++;
        continue;
      }
      for (const {segment, index} of graphemes.segment(part)) {
        if (value !== segment) continue;
        if (backwards && at + index < cursor) target = at + index;
        if (!backwards && at + index > cursor) {
          this.move(at + index);
          return;
        }
      }
      at += part.length;
    }

    this.move(target);
  }

  erase(kind: Movement, backwards: boolean) {
    const {draft, cursor} = this.current;
    if (kind === "char" && this.current.selected) {
      this.apply(replace(draft, cursor, cursor + 1, []));
      return;
    }

    let target = this.boundary(kind, backwards);
    if (target === cursor && kind === "line") {
      target = this.boundary("char", backwards);
    }
    if (target === cursor) return;

    const start = Math.min(cursor, target);
    const stop = Math.max(cursor, target);
    const next = replace(draft, start, stop, []);
    if (kind === "char") {
      this.apply(next);
      return;
    }

    const action = backwards ? "killLeft" : "killRight";
    const removed = slice(draft, start, stop);
    const prior = this.last === action ? this.kills.shift() : undefined;
    let killed = removed;
    if (prior) killed = backwards ? join(removed, prior) : join(prior, removed);

    this.kills.unshift(killed);
    if (this.kills.length > 20) this.kills.pop();
    this.apply(next, action);
  }

  yankEdit(kill: "latest" | "older") {
    const cycle = kill === "older";
    if (this.kills.length === 0 || (cycle && this.last !== "yank")) return;

    const {draft, cursor} = this.current;
    const start = cycle
      ? cursor - size(this.kills[this.yankIndex] ?? [])
      : cursor;
    this.yankIndex = cycle ? (this.yankIndex + 1) % this.kills.length : 0;
    if (!cycle) this.last = undefined;
    this.apply(
      replace(draft, start, cursor, this.kills[this.yankIndex] ?? []),
      "yank",
    );
  }

  insert(parts: Draft, action?: "typing") {
    const {draft, cursor} = this.current;
    if (action === "typing" && /^\s/u.test(plain(parts))) this.last = undefined;
    this.apply(replace(draft, cursor, cursor, parts), action);
  }

  paste(text: string, images?: Draft) {
    const {draft, cursor} = this.current;
    if (images) {
      if (text) this.insert([text]);

      const left = slice(draft, 0, cursor);
      const right = slice(draft, cursor);
      const before = isImage(left.at(-1)) && isImage(images[0]) ? [" "] : [];
      const after = isImage(right[0]) && isImage(images.at(-1)) ? [" "] : [];

      this.apply({
        draft: join(left, before, images, after, right),
        cursor: cursor + before.length + size(images),
      });
    } else if (this.repeat === text) {
      this.apply(replace(draft, cursor - 1, cursor, [text]));
    } else if (longPaste(text)) {
      this.insert([{type: "paste", text}]);
      this.repeat = text;
    } else if (text) {
      this.insert([text]);
    }
  }
}
