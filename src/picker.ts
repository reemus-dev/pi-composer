import {
  type KeybindingsManager,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import {
  Input,
  Key,
  matchesKey,
  replaceControlCharacters,
  truncateToWidth,
  type TUI,
  type TuiMouseEvent,
  visibleWidth,
} from "@earendil-works/pi-tui";
import {type Draft, numbered} from "./draft.js";
import {type History, newest, type Prompt} from "./history.js";
import {Layout} from "./layout.js";
import {copyDraft, preview} from "./media.js";
import type {Selection, Surface} from "./selection.js";

type Choice = {draft: Draft; replace: boolean} | undefined;
type Action = "append" | "replace" | "copy";
type Hit = {prompt: Prompt; start: number; end: number};
type Target = {row: number; left: number; right: number; run: () => void};

function age(time: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - time) / 60000));
  if (minutes === 0) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1440)}d`;
}

function safeText(part: string) {
  return part.split("\n").map(replaceControlCharacters).join("\n");
}

function fit(text: string, width: number) {
  const clipped = truncateToWidth(text, width);
  return clipped + " ".repeat(Math.max(0, width - visibleWidth(clipped)));
}

function highlight(
  hit: Hit,
  theme: Theme,
  from = 0,
  to = hit.prompt.text.length,
) {
  const {
    prompt: {text},
    start,
    end,
  } = hit;
  const match =
    start === end
      ? ""
      : theme.bold(theme.fg("accent", safeText(text.slice(start, end))));
  return (
    safeText(text.slice(from, start)) + match + safeText(text.slice(end, to))
  );
}

export class Picker {
  private readonly input: Input;
  private bodyHeight = 0;
  private all = false;
  private scan = new AbortController();
  private status = "";
  private readonly prompts = new Map<string, Prompt>();
  private pattern?: RegExp;
  private hits: Hit[] = [];
  private index = 0;
  private pinned = false;
  private loading?: {prompt: Prompt; promise: Promise<Draft>};
  private draft?: Draft;
  private notice = "";
  private timer?: ReturnType<typeof setTimeout>;
  private targets: Target[] = [];
  private panel = {x: 0, y: 0, height: 0};
  private wrapped?: {width: number; layout: Layout};
  surface?: Surface;
  private scroll?: number;

  constructor(
    private readonly tui: TUI,
    private readonly theme: Theme,
    private readonly history: History,
    private readonly hasDraft: boolean,
    private readonly keys: KeybindingsManager,
    private readonly selection: Selection,
    private readonly done: (result?: Choice) => void,
  ) {
    this.input = new Input({
      prompt: "  ",
      placeholder: "Search messages…",
      placeholderStyle: (text) => theme.fg("muted", text),
    });
    void this.search(false);
  }

  dispose() {
    this.scan.abort();
    clearTimeout(this.timer);
  }

  private async search(all: boolean) {
    this.scan.abort();
    this.scan = new AbortController();
    const {signal} = this.scan;
    this.all = all;
    this.status = "Searching…";
    this.prompts.clear();
    this.filter();
    try {
      for await (const batch of this.history.list(
        all ? "all" : "project",
        signal,
      )) {
        if (signal.aborted) return;
        const previous = this.hits[this.index];
        const size = this.prompts.size;
        const updates = newest(this.prompts, batch);
        if (updates.length === 0) continue;
        if (this.prompts.size < size + updates.length) {
          this.hits = this.hits.filter(
            ({prompt}) => this.prompts.get(prompt.key) === prompt,
          );
        }
        this.add(updates);
        const index =
          this.pinned && previous
            ? this.hits.findIndex(
                ({prompt}) => prompt.key === previous.prompt.key,
              )
            : 0;
        if (previous === this.hits[index]) this.index = index;
        else this.select(index);
        this.tui.requestRender();
      }
      if (!signal.aborted) this.status = "";
    } catch {
      if (!signal.aborted) this.status = "History unavailable";
    }
    if (!signal.aborted) this.tui.requestRender();
  }

  private add(batch: Iterable<Prompt>) {
    for (const prompt of batch) {
      const match = this.pattern?.exec(prompt.text);
      if (match === null) continue;
      const start = match?.index ?? 0;
      this.hits.push({prompt, start, end: start + (match?.[0].length ?? 0)});
    }
    this.hits.sort((a, b) => b.prompt.time - a.prompt.time);
  }

  private filter() {
    const query = this.input.getValue().trim();
    this.pattern = query
      ? new RegExp(query.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "iu")
      : undefined;
    this.hits = [];
    this.add(this.prompts.values());
    this.pinned = false;
    this.select(0);
  }

  private select(index: number) {
    this.index = index;
    this.scroll = undefined;
    this.wrapped = undefined;
    clearTimeout(this.timer);
    this.notice = "";
    const hit = this.hits[index];
    if (this.loading?.prompt !== hit?.prompt) {
      this.loading = undefined;
      this.draft = undefined;
    }
    if (hit && hit.prompt.images > 0 && !this.draft) void this.load(hit);
  }

  private async load(hit: Hit, action?: "append" | "replace") {
    try {
      this.loading ??= {prompt: hit.prompt, promise: hit.prompt.load()};
      const loading = this.loading;
      const draft = await loading.promise;
      if (
        this.scan.signal.aborted ||
        loading !== this.loading ||
        hit !== this.hits[this.index]
      ) {
        return;
      }
      this.draft = draft;
      if (action === undefined) this.tui.requestRender();
      else this.done({draft, replace: action === "replace"});
    } catch {
      if (this.scan.signal.aborted || hit !== this.hits[this.index]) return;
      this.loading = undefined;
      this.notice = "Load failed";
      this.tui.requestRender();
    }
  }

  private apply(action: Action) {
    const hit = this.hits[this.index];
    if (!hit) return;
    this.pinned = true;
    if (action === "copy") void this.copy(hit);
    else void this.load(hit, action);
  }

  private async copy(hit: Hit) {
    const pending = this.loading?.promise;
    let notice = "Copied";
    try {
      await copyDraft(() => pending ?? hit.prompt.load());
    } catch {
      notice = "Copy failed";
    }
    if (this.scan.signal.aborted || hit !== this.hits[this.index]) return;
    this.notice = notice;
    this.tui.requestRender();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.notice = "";
      this.tui.requestRender();
    }, 1500);
  }

  private move(index: number) {
    this.pinned = true;
    if (this.hits[index] && index !== this.index) this.select(index);
  }

  private pan(delta: number) {
    this.pinned = true;
    this.scroll = Math.max(0, (this.scroll ?? 0) + delta);
  }

  handleInput(data: string) {
    const step = Math.max(1, Math.ceil(this.panel.height / 2));
    if (matchesKey(data, Key.escape) || matchesKey(data, "alt+h")) this.done();
    else if (matchesKey(data, Key.tab)) void this.search(!this.all);
    else if (matchesKey(data, Key.up)) this.move(this.index - 1);
    else if (matchesKey(data, Key.down)) this.move(this.index + 1);
    else if (matchesKey(data, Key.pageUp)) this.pan(-step);
    else if (matchesKey(data, Key.pageDown)) this.pan(step);
    else if (matchesKey(data, Key.enter)) this.apply("append");
    else if (this.keys.matches(data, "app.message.copy")) this.apply("copy");
    else if (this.hasDraft && matchesKey(data, Key.ctrl("r"))) {
      this.apply("replace");
    } else {
      const before = this.input.getValue();
      this.input.handleInput(data);
      const safe = replaceControlCharacters(this.input.getValue()).slice(
        0,
        4096,
      );
      if (safe !== this.input.getValue()) this.input.setValue(safe);
      if (before !== safe) this.filter();
    }
  }

  handleMouse(event: TuiMouseEvent) {
    const {x, y} = event;
    if (y === 1) this.input.handleMouse({...event, y: 0});
    if (event.type === "click" && event.button === "left") {
      this.targets
        .find((t) => t.row === y && x >= t.left && x < t.right)
        ?.run();
    }
    const panel = this.panel;
    if (
      event.type === "wheel" &&
      x >= panel.x &&
      y >= panel.y &&
      y < panel.y + panel.height
    ) {
      this.pan(event.wheelDelta ?? 0);
    }
    return {handled: true};
  }

  // ─── Layout ───

  private button(row: number, left: number, label: string, run: () => void) {
    this.targets.push({row, left, right: left + visibleWidth(label), run});
    return label;
  }

  private header(width: number) {
    const accent = (text: string) =>
      this.theme.fg("accent", this.theme.bold(text));
    const muted = (text: string) => this.theme.fg("muted", text);
    const title = this.theme.fg("border", "── ") + accent("History") + " ";
    const left = width - 16;
    const project = this.button(0, left, "Project", () => {
      if (this.all) void this.search(false);
    });
    const all = this.button(0, left + 10, "All", () => {
      if (!this.all) void this.search(true);
    });
    const space = Math.max(0, left - visibleWidth(title) - 1);
    return (
      title +
      this.theme.fg("border", "─".repeat(space) + " ") +
      (this.all ? muted(project) : accent(project)) +
      this.theme.fg("borderMuted", " │ ") +
      (this.all ? accent(all) : muted(all)) +
      this.theme.fg("border", " ──")
    );
  }

  private field(width: number) {
    const count =
      this.hits.length > 0 ? `${this.index + 1} of ${this.hits.length}` : "";
    const status = this.notice || this.status || count;
    const suffix = width > status.length + 16 ? `  ${status}  ` : "";
    return (
      this.input.render(width - suffix.length).join("") +
      this.theme.fg("muted", suffix)
    );
  }

  private footer(row: number, width: number) {
    const actions = [
      {
        key: "Enter",
        label: this.hasDraft ? "Append" : "Load",
        run: () => this.apply("append"),
      },
    ];
    if (this.hasDraft) {
      actions.push({
        key: "Ctrl+R",
        label: "Replace",
        run: () => this.apply("replace"),
      });
    }
    actions.push(
      {
        key:
          this.keys
            .getKeys("app.message.copy")[0]
            ?.replaceAll(/(^|\+)\w/gu, (s) => s.toUpperCase()) ?? "",
        label: "Copy",
        run: () => this.apply("copy"),
      },
      {key: "Tab", label: "Scope", run: () => void this.search(!this.all)},
      {key: "Esc", label: "Close", run: () => this.done()},
    );
    const fits = (gap: string) =>
      visibleWidth(
        actions.map((a) => `${a.key} ${a.label}`.trim()).join(gap),
      ) <= width;
    // Scope is also clickable in the header. Keep the other shortcuts first.
    if (!fits(" ")) actions.splice(-2, 1);
    const compact = !fits(" ");
    const gap = fits("   ") ? "   " : " ";
    let line = "  ";
    for (const action of actions) {
      const shortcut =
        compact || !action.key ? "" : this.theme.fg("accent", action.key) + " ";
      const label = shortcut + this.theme.fg("muted", action.label);
      if (action.label === "Close") {
        line = fit(line, Math.max(0, width - visibleWidth(label) + 2));
      }
      line += this.button(row, visibleWidth(line), label, action.run) + gap;
    }
    return line.trimEnd();
  }

  private result(hit: Hit, width: number) {
    const {prompt, start} = hit;
    const selected = hit === this.hits[this.index];
    const name = this.all
      ? `${truncateToWidth(replaceControlCharacters(prompt.project), Math.floor(width / 4))} `
      : "";
    const marker = selected ? this.theme.fg("accent", "›") : " ";
    const prefix = `${marker} ${this.theme.fg("muted", age(prompt.time).padStart(3))}  ${name}`;
    const count =
      prompt.images > 0 ? this.theme.fg("muted", ` ${prompt.images} img`) : "";
    const space = Math.max(1, width - visibleWidth(prefix + count));
    const from = Math.max(0, start - Math.floor(space / 5));
    const snippet =
      (from > 0 ? "…" : "") +
      highlight(hit, this.theme, from, hit.end + space * 2).replaceAll(
        /\s+/gu,
        " ",
      );
    const line = prefix + fit(snippet, space) + count;
    return selected ? this.theme.bg("selectedBg", line) : line;
  }

  private detail(hit: Hit, width: number, height: number) {
    if (
      !this.wrapped ||
      this.wrapped.width !== width ||
      (this.draft && this.wrapped.layout.draft !== this.draft)
    ) {
      const layout = new Layout(this.draft ?? [hit.prompt.text], width, hit);
      this.wrapped = {width, layout};
      this.scroll = Math.max(0, layout.matchRow - Math.floor(height / 3));
    }
    const {layout} = this.wrapped;
    const images: string[][] = [];
    for (const {part, number} of numbered(this.draft ?? [])) {
      if (typeof part !== "string" && part.type === "image") {
        images.push(
          preview(part, number, width, Math.ceil(height / 2), this.theme),
        );
      }
    }
    const total = images.reduce(
      (sum, block) => sum + block.length,
      layout.height,
    );
    const top = Math.min(this.scroll ?? 0, Math.max(0, total - height));
    this.scroll = top;
    if (top < layout.height && (!hit.prompt.images || this.draft)) {
      this.surface = {
        ...this.panel,
        layout,
        first: top,
        height: Math.min(height, layout.height - top),
      };
    }
    const rows = layout.render(
      -1,
      false,
      false,
      this.theme,
      top,
      height,
      this.selection.range(layout),
    );
    let at = layout.height;
    for (const block of images) {
      // Never emit a graphics placement whose upper rows are outside the panel.
      if (at >= top && at + block.length <= top + height) rows.push(...block);
      else if (at < top + height && at + block.length > top) {
        const visible =
          Math.min(at + block.length, top + height) - Math.max(at, top);
        for (let i = 0; i < visible; i++) rows.push("");
      }
      at += block.length;
    }
    return rows;
  }

  render(width: number, focused: boolean, reserved: number) {
    this.targets = [];
    this.surface = undefined;
    this.input.focused = focused;
    const rows = this.tui.terminal.rows;
    const height = Math.max(
      4,
      Math.min(18, Math.floor(rows * 0.55), rows - reserved - 4),
    );
    const rule = this.theme.fg("borderMuted", "─".repeat(width));
    const lines = [
      truncateToWidth(this.header(width), width),
      this.field(width),
    ];
    const rules = height >= 8;
    if (rules) lines.push(rule);
    const start = lines.length;
    const body = height - start - (rules ? 2 : 1);
    const hit = this.hits[this.index];
    this.panel.height = 0;
    if (hit) lines.push(...this.body(hit, width, body, lines.length));
    else {
      const empty = this.all ? "No matches" : "No matches · Tab to search All";
      lines.push(
        this.theme.fg(
          "muted",
          truncateToWidth(`  ${this.status || empty}`, width),
        ),
      );
    }
    // Keep the search field still while filtering without filling a tall terminal.
    this.bodyHeight = Math.max(this.bodyHeight, lines.length - start);
    while (lines.length < start + Math.min(this.bodyHeight, body)) {
      lines.push("");
    }
    if (rules) lines.push(rule);
    lines.push(
      truncateToWidth(this.footer(lines.length, Math.max(1, width - 4)), width),
    );
    return lines;
  }

  private body(hit: Hit, width: number, height: number, row: number) {
    const split = height >= 3 && width >= 76;
    const stackedRows = height >= 5 ? Math.min(4, Math.floor(height / 3)) : 0;
    const size = Math.min(this.hits.length, split ? height : stackedRows);
    const listWidth = split ? Math.floor(width * 0.4) : Math.max(1, width - 2);
    const first = Math.max(
      0,
      Math.min(this.index - Math.floor(size / 2), this.hits.length - size),
    );
    const list: string[] = [];
    for (let i = 0; i < size; i++) {
      const entry = this.hits[first + i];
      if (!entry) continue;
      this.button(row + i, 1, " ".repeat(listWidth), () =>
        this.move(this.hits.indexOf(entry)),
      );
      list.push(" " + fit(this.result(entry, listWidth), listWidth));
    }
    const x = split ? listWidth + 4 : 2;
    const stacked = !split && size > 0;
    const offset = stacked ? size + 1 : 0;
    const h = height - offset;
    this.panel = {x, y: row + offset, height: h};
    const detail = this.detail(hit, Math.max(1, width - x - 1), h);
    if (!split) {
      if (stacked) list.push(this.theme.fg("borderMuted", "─".repeat(width)));
      return [...list, ...detail.map((line) => "  " + line)];
    }
    const divider = this.theme.fg("borderMuted", " │ ");
    const empty = " ".repeat(listWidth + 1);
    const lines: string[] = [];
    const n = Math.min(
      h,
      Math.max(3, list.length, detail.length, this.bodyHeight),
    );
    for (let i = 0; i < n; i++) {
      lines.push((list[i] ?? empty) + divider + (detail[i] ?? ""));
    }
    return lines;
  }
}
