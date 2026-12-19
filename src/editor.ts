import {AsyncLocalStorage} from "node:async_hooks";
import {
  CustomEditor,
  type ExtensionAPI,
  type ExtensionContext,
  type KeybindingsManager,
} from "@earendil-works/pi-coding-agent";
import {
  type AutocompleteProvider,
  type EditorTheme,
  isKeyRelease,
  matchesKey,
  StdinBuffer,
  truncateToWidth,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import {Border} from "./border.js";
import {Completion, coordinates} from "./completion.js";
import {Cycling} from "./cycling.js";
import {type Draft, numbered, plain, replace, type Snapshot} from "./draft.js";
import {append, Editing, end} from "./editing.js";
import {History} from "./history.js";
import {EditingKeys, enter, pasteKey} from "./keys.js";
import {Layout} from "./layout.js";
import {candidates, clipboard, pastedText, PasteError} from "./media.js";
import {Submissions} from "./message.js";
import {Picker} from "./picker.js";
import {preview} from "./preview.js";
import {Review} from "./review.js";
import {Selection} from "./selection.js";
import {clean} from "./text.js";
import {choices, externalEdit, pasteText} from "./transfer.js";

const START = "\u001B[200~";
const END = "\u001B[201~";

type Frame = {draft: Draft; width: number; layout: Layout};

export class Composer extends CustomEditor {
  private readonly ctx: ExtensionContext;
  private readonly keys: KeybindingsManager;
  private readonly editing = new Editing();
  private readonly selection: Selection;
  private readonly editingKeys = new EditingKeys();
  private readonly border = new Border();
  private hintTimer?: ReturnType<typeof setTimeout>;
  private readonly menu: Completion;
  private readonly prompts: History;
  readonly submissions: Submissions;
  fork?: {text: string; draft: Draft};
  private cycle?: Cycling;
  private picker?: Picker;
  private frame?: Frame;
  private width = 80;
  private first = 0;
  private top = 0;
  private visible = 1;
  private column?: number;
  private alert = "";
  private readonly external = new AsyncLocalStorage<{
    original: Snapshot;
    edit: Awaited<ReturnType<typeof externalEdit>>;
  }>();
  private review?: Review;
  private offer?: () => void;
  private scanning?: AbortController;
  private readonly reviewKey: boolean;
  private outgoing?: string;
  private retry?: {snapshot: Snapshot; text?: string};
  private pairedRead?: Snapshot;
  private bracketed?: string;
  private loading?: "input" | "external";
  private readonly deferredKeys: string[] = [];
  private closed = false;

  constructor(
    tui: TUI,
    theme: EditorTheme,
    keys: KeybindingsManager,
    ctx: ExtensionContext,
    commands: ExtensionAPI["getCommands"],
  ) {
    super(tui, theme, keys, {paddingX: 0, embedWorkingStatus: true});
    this.ctx = ctx;
    this.selection = new Selection(tui);
    this.submissions = new Submissions(commands);
    this.keys = keys;
    this.reviewKey = !Object.values(keys.getResolvedBindings())
      .flat()
      .includes("alt+a");
    this.prompts = new History(ctx, this.submissions);
    this.menu = new Completion({
      get: () => this.editing.current,
      apply: (snapshot) => this.change(() => this.editing.apply(snapshot)),
      render: () => this.tui.requestRender(),
      theme,
      keys,
    });
  }

  close() {
    this.closed = true;
    this.scanning?.abort();
    clearTimeout(this.hintTimer);
    this.cycle?.stop();
    this.picker?.dispose();
    this.menu.cancel();
  }

  override setPaddingX() {
    super.setPaddingX(0);
  }

  override setWorkingStatusIndicator(indicator: Border["indicator"]) {
    this.border.indicator = indicator;
  }

  override setAutocompleteProvider(provider: AutocompleteProvider) {
    this.menu.setProvider(provider);
  }

  override setAutocompleteMaxVisible(limit: number) {
    super.setAutocompleteMaxVisible(limit);
    this.menu.maxVisible = super.getAutocompleteMaxVisible();
  }

  override isShowingAutocomplete() {
    // Presentable defers transcript shortcuts while the editor owns a menu.
    return this.menu.active || !!this.picker || !!this.review;
  }

  override get capturesViewportInput() {
    return this.isShowingAutocomplete();
  }

  override getText() {
    return plain(this.editing.current.draft);
  }

  override getCursor() {
    return coordinates(this.editing.current);
  }

  override getLines() {
    return this.getText().split("\n");
  }

  override getExpandedText() {
    if (this.outgoing !== undefined) return this.outgoing;
    const current = this.editing.current;
    // Pi restores the queue by reading the draft and writing the combined
    // string synchronously. This also covers interruptions outside key handlers.
    this.pairedRead = current;
    queueMicrotask(() => {
      this.pairedRead = undefined;
    });
    return plain(current.draft, true);
  }

  override setText(text: string) {
    const external = this.external.getStore();
    if (external) {
      this.external.exit(() =>
        this.serialize(async () => {
          const result = await external.edit.read(text, this.ctx.cwd);
          if (!result || this.closed) return;
          if (this.editing.current !== external.original) {
            throw new Error("Draft changed. External edit not applied.");
          }
          this.attach(result, end);
        }, "external"),
      );
      return;
    }
    const value = clean(text);
    const {current} = this.editing;
    let draft: Draft = value ? [value] : [];
    const fork = this.fork;
    this.fork = undefined;
    if (fork?.text === text) {
      draft = fork.draft;
    } else if (text === plain(current.draft, true)) {
      return;
    } else if (value && this.pairedRead === current) {
      draft = this.submissions.retrieve(text, current.draft);
      this.retry = undefined;
    }
    this.pairedRead = undefined;
    if (draft.length === 0 && current.draft.length === 0) return;
    this.change(() => this.editing.apply(end(draft)));
  }

  override insertTextAtCursor(text: string) {
    this.change(() => this.editing.insert([clean(text)]));
  }

  override addToHistory() {
    // Read the actual session branch, not Pi's deduplicated prompt strings.
  }

  recorded(text: string, count: number) {
    const delivered = this.submissions.delivered(text, count);
    if (
      (count === 0 && this.retry?.text === text) ||
      (delivered && this.retry?.snapshot.draft === delivered.draft)
    ) {
      this.retry = undefined;
    }
    return delivered;
  }

  restoreRejected(draft: Draft) {
    if (this.retry?.snapshot.draft === draft) this.retry = undefined;
    const next = append(this.editing.current.draft, draft);
    this.change(() => this.editing.apply(end(next)));
  }

  entry(id: string) {
    return this.prompts.entry(id)?.load();
  }

  async restoreTree(id: string) {
    this.stopCycling();
    const original = this.editing.current;
    if (this.getText().trim()) return;
    const draft = await this.entry(id);
    if (draft && original === this.editing.current && !this.closed) {
      this.change(() => this.editing.apply(end(draft)));
    }
  }

  private stopCycling() {
    this.cycle?.stop();
    this.cycle = undefined;
  }

  private resetHints() {
    this.selection.clear();
    this.alert = "";
    this.column = undefined;
    this.border.hover = undefined;
    this.scanning?.abort();
    this.offer = undefined;
  }

  private change(action: () => void | "update" | "cancel") {
    const before = this.editing.current.draft;
    this.resetHints();
    const update = action() === "update";
    if (this.editing.current.draft !== before) {
      this.stopCycling();
      this.onChange?.(this.getText());
    }
    if (update) {
      void this.menu.update().catch((error: unknown) => this.report(error));
    } else this.menu.cancel();
    this.tui.requestRender();
  }

  private report(error: unknown) {
    this.alert = clean(
      error instanceof Error ? error.message : String(error),
    ).replaceAll("\n", " ");
    this.tui.requestRender();
  }

  private geometry() {
    const {draft} = this.editing.current;
    if (this.frame?.draft !== draft || this.frame.width !== this.width) {
      this.frame = {
        draft,
        width: this.width,
        layout: new Layout(draft, this.width),
      };
    }
    return this.frame.layout;
  }

  private above(width: number) {
    const theme = this.ctx.ui.theme;
    if (this.alert) {
      return [theme.fg("error", truncateToWidth(this.alert, width))];
    }
    const {draft, cursor, selected} = this.editing.current;
    if (!selected) return [];
    const active = numbered(draft).find((part) => part.start === cursor);
    if (
      !active ||
      typeof active.part === "string" ||
      active.part.type !== "image"
    ) {
      return [];
    }
    const height = Math.max(
      1,
      Math.min(12, Math.floor(this.tui.terminal.rows * 0.3)),
    );
    return preview(active.part, active.number, width, height, theme);
  }

  override render(width: number) {
    this.width = width;
    const layout = this.geometry();
    const {cursor} = this.editing.current;
    const {row} = layout.position(cursor);
    const max = Math.max(5, Math.floor(this.tui.terminal.rows * 0.3));
    this.visible = Math.min(max, layout.height);
    this.first = Math.max(
      0,
      row - this.visible + 1,
      Math.min(this.first, row, layout.height - this.visible),
    );
    const above =
      this.review?.render(width, this.visible + 2) ??
      this.picker?.render(width, this.focused, this.visible + 2) ??
      this.above(width);
    this.top = above.length;
    this.selection.update(
      {layout, x: 0, y: this.top + 1, first: this.first, height: this.visible},
      this.picker?.surface,
    );
    if (this.picker && !this.getText() && !this.border.indicator) {
      return [...above, this.renderBottomBorder(width, 0)];
    }
    return [
      ...above,
      this.border.render(
        width,
        this.first,
        this.editing,
        this.ctx.ui.theme,
        this.borderColor,
        this.offer ? `${this.reviewKey ? "Alt+A " : ""}Review attachments` : "",
      ),
      ...layout.render(
        this.picker || this.review ? -1 : cursor,
        !!this.editing.current.selected,
        this.focused,
        this.ctx.ui.theme,
        this.first,
        this.visible,
        this.selection.range(layout),
      ),
      this.renderBottomBorder(width, layout.height - this.first - this.visible),
      ...this.menu.render(width),
    ];
  }

  override handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (this.review) return this.review.handleMouse(event);
    const y = event.y - this.top;
    const selection = this.selection.handleMouse(event);
    if (selection) return selection;
    if (this.picker) {
      if (y < 0 || this.editing.current.draft.length === 0) {
        return this.picker.handleMouse(event);
      }
      if (event.type !== "click" || event.button !== "left") return;
      this.picker.dispose();
      this.picker = undefined;
    }
    if (y >= this.visible + 2) {
      return this.menu.handleMouse({...event, y: y - this.visible - 2});
    }
    const action = y === 0 ? this.border.hit(event.x) : undefined;
    if (event.type === "move") {
      const changed = this.border.hover !== action;
      this.border.hover = action;
      // Pi doesn't send a leave event when the pointer exits into the transcript.
      clearTimeout(this.hintTimer);
      if (action) {
        this.hintTimer = setTimeout(() => {
          if (!this.border.hover) return;
          this.border.hover = undefined;
          this.tui.requestRender();
        }, 2000);
      }
      return {handled: true, render: changed};
    }
    if (event.type !== "click" || event.button !== "left" || this.loading) {
      return;
    }
    if (action === "review") this.offer?.();
    else if (action) this.button(action);
    else if (y > 0 && y <= this.visible) this.clickDraft(event.x, y - 1);
    return {handled: true, focus: true};
  }

  private clickDraft(column: number, visibleRow: number) {
    const layout = this.geometry();
    const row = this.first + visibleRow;
    const cursor = layout.offset(row, column);
    const margin = Math.min(2, Math.floor(this.visible / 3));
    if (
      (visibleRow < margin && this.first > 0) ||
      (visibleRow >= this.visible - margin &&
        this.first + this.visible < layout.height)
    ) {
      this.first = row - Math.floor(this.visible / 2);
    }
    this.change(() => this.editing.move(cursor));
  }

  private button(action: "stash" | "restore" | "undo") {
    this.change(() => {
      if (action === "undo") this.editing.undoEdit();
      else this.editing.toggleStash();
    });
  }

  private async browse(older: boolean, directory = false) {
    if (this.cycle?.directory !== directory) {
      if (!older) return;
      const original = this.cycle?.original ?? this.editing.current;
      this.stopCycling();
      this.cycle = new Cycling(
        this.prompts,
        original,
        directory,
        this.ctx.isIdle() ? this.retry?.snapshot : undefined,
      );
    }
    const cycle = this.cycle;
    this.menu.cancel();
    const s = await cycle.step(older);
    if (this.cycle !== cycle) return;
    if (cycle.finished) this.cycle = undefined;
    if (!s) return;
    this.resetHints();
    this.editing.browse(s, cycle.original);
    this.onChange?.(this.getText());
    this.tui.requestRender();
  }

  private search() {
    this.menu.cancel();
    this.stopCycling();
    this.border.hover = undefined;
    const {draft} = this.editing.current;
    this.picker = new Picker(
      this.tui,
      this.ctx.ui.theme,
      this.prompts,
      draft.length > 0,
      this.keys,
      this.selection,
      (result) => {
        this.picker?.dispose();
        this.picker = undefined;
        this.tui.requestRender();
        if (!result || this.closed) return;
        if (draft !== this.editing.current.draft) {
          this.report("Draft changed. Reopen history to choose a message.");
          return;
        }
        const next = result.replace
          ? result.draft
          : append(draft, result.draft);
        this.change(() => this.editing.apply(end(next)));
      },
    );
  }

  private vertical(direction: number, page: boolean) {
    const layout = this.geometry();
    const {cursor} = this.editing.current;
    const {row, column} = layout.position(cursor);
    const older = direction < 0;
    const edge = older ? row === 0 : row === layout.height - 1;
    if (!page && edge) {
      if (this.cycle || (older && cursor === 0)) {
        void this.browse(older, this.cycle?.directory).catch((error: unknown) =>
          this.report(error),
        );
      } else {
        this.change(() =>
          this.editing.move(this.editing.boundary("line", older)),
        );
      }
      return;
    }
    const goal = this.column ?? column;
    const target = row + direction * (page ? this.visible : 1);
    this.change(() => this.editing.move(layout.offset(target, goal)));
    this.column = goal;
  }

  private send(text: string, follow: boolean) {
    if (!text || !this.onSubmit) return;
    const handler = follow
      ? this.actionHandlers.get("app.message.followUp")
      : undefined;
    // Pi's callback does not report a failed preflight (e.g. no model).
    // Keep the last unrecorded submission reachable via session history.
    const snapshot = this.editing.current;
    if (
      snapshot.draft.some(
        (part) => typeof part !== "string" && part.type === "image",
      )
    ) {
      this.retry = {snapshot};
    } else if (!text.startsWith("!") && !/^\/[\w:-]+(?:\s|$)/u.test(text)) {
      this.retry = {snapshot, text};
    }
    this.change(() => this.editing.reset());
    if (handler) {
      this.outgoing = text;
      try {
        handler();
      } finally {
        this.outgoing = undefined;
      }
    } else this.onSubmit(text);
  }

  private submit(follow: boolean) {
    if (this.disableSubmit) return;
    const original = this.editing.current;
    const {draft} = original;
    const missing = numbered(draft).find(
      ({part}) => typeof part !== "string" && part.type === "missing",
    );
    if (missing) {
      this.report(
        `Remove or replace missing image ${missing.number} before sending.`,
      );
      return;
    }
    const text = plain(draft, true).trim();
    if (
      draft.every((part) => typeof part === "string" || part.type !== "image")
    ) {
      this.send(text, follow);
      return;
    }
    this.stopCycling();
    this.serialize(async () => {
      const message = await this.submissions.prepare(draft);
      if (this.editing.current !== original) {
        throw new Error("Draft changed. Review it before sending.");
      }
      if (!this.closed && this.onSubmit) {
        this.submissions.submit(message, !this.ctx.isIdle(), (raw) =>
          this.send(raw, follow),
        );
      }
    });
  }

  private serialize(
    run: () => Promise<void>,
    mode: "input" | "external" = "input",
  ) {
    this.loading = mode;
    this.menu.cancel();
    void run().then(
      () => this.resume(),
      (error: unknown) => {
        this.resume(true);
        this.report(error);
      },
    );
  }

  private resume(failed = false) {
    this.loading = undefined;
    if (this.closed) return;
    const pending = this.deferredKeys.splice(0);
    for (const key of pending) {
      if (
        failed &&
        (this.keys.matches(key, "tui.input.submit") ||
          this.keys.matches(key, "app.message.followUp"))
      ) {
        continue;
      }
      this.handleInput(key);
    }
    this.tui.requestRender();
  }

  private openExternal(handler: () => void) {
    const original = this.editing.current;
    this.serialize(async () => {
      const edit = await externalEdit(original.draft);
      if (this.closed || this.editing.current !== original) return;
      // Pi's action returns void and calls setText asynchronously only on
      // success. Scope the import to that call, not the next arbitrary write.
      this.outgoing = edit.text;
      try {
        this.external.run({original, edit}, handler);
      } finally {
        this.outgoing = undefined;
      }
    }, "external");
  }

  private attach(
    result: ReturnType<typeof choices>,
    build: (draft: Draft) => Snapshot,
  ) {
    const original = this.editing.current;
    this.resetHints();
    this.menu.cancel();
    const finish = (selected: ReadonlySet<number>) => {
      this.review = undefined;
      if (this.closed) return;
      if (this.editing.current !== original) {
        this.report("Draft changed. Attachments not applied.");
        return;
      }
      this.change(() => {
        const next = build(result.apply(selected));
        if (next !== original) this.editing.apply(next);
      });
    };
    if (result.items.length === 0) {
      finish(new Set());
      return;
    }
    this.review = new Review(
      this.tui,
      this.ctx.ui.theme,
      this.keys,
      result.items,
      finish,
    );
    this.tui.requestRender();
  }

  private offerAttachments(text: string, start: number) {
    const current = this.editing.current;
    this.scanning = new AbortController();
    void candidates(text, this.ctx.cwd, this.scanning.signal)
      .then((paths) => {
        if (
          paths.length === 0 ||
          this.closed ||
          current !== this.editing.current ||
          this.picker ||
          this.review
        ) {
          return;
        }
        this.offer = () =>
          this.attach(choices(text, paths), (draft) => {
            if (draft.length === 1 && draft[0] === text) return current;
            return replace(current.draft, start, current.cursor, draft);
          });
        this.tui.requestRender();
      })
      .catch((error: unknown) => this.report(error));
  }

  private paste(text?: string) {
    this.stopCycling();
    const original = this.editing.current;
    if (
      text !== undefined &&
      !text.includes(".") &&
      !text.trimStart().startsWith("/")
    ) {
      this.change(() => {
        this.editing.paste(text);
      });
      return;
    }
    this.serialize(async () => {
      const cwd = this.ctx.cwd;
      let result;
      try {
        result =
          text === undefined
            ? await clipboard(cwd)
            : await pastedText(text, cwd);
      } catch (error) {
        if (
          error instanceof PasteError &&
          error.text &&
          !this.closed &&
          this.editing.current === original
        ) {
          this.change(() => {
            this.editing.paste(clean(error.text));
          });
        }
        throw error;
      }
      if (!result) throw new Error("Clipboard is empty.");
      if (this.closed) return;
      if (this.editing.current !== original) {
        throw new Error("Draft changed. Paste again.");
      }
      const value = clean(result.text);
      const draft = result.draft?.map((part) =>
        typeof part === "string" ? clean(part) : part,
      );
      this.change(() => {
        const start = this.editing.paste(value, draft);
        if (!draft && value.includes(".")) this.offerAttachments(value, start);
      });
    });
  }

  private dispatchChunk(data: string) {
    const input = new StdinBuffer();
    input.on("data", (key) => this.handleInput(key));
    input.on("paste", (text) => this.handleInput(START + text + END));
    input.process(data);
    for (const key of input.flush()) this.handleInput(key);
    input.destroy();
  }

  private collect(data: string) {
    const start = data.indexOf(START);
    if (this.bracketed === undefined) {
      if (start < 0) return false;
      if (start > 0) this.dispatchChunk(data.slice(0, start));
      this.bracketed = data.slice(start + START.length);
    } else if (this.keys.matches(data, "app.clear")) {
      this.bracketed = undefined;
      return true;
    } else this.bracketed += data;
    const at = this.bracketed.indexOf(END);
    if (at < 0) return true;
    const text = pasteText(this.bracketed.slice(0, at));
    const trailing = this.bracketed.slice(at + END.length);
    this.bracketed = undefined;
    if (text) this.paste(text);
    if (trailing) this.dispatchChunk(trailing);
    return true;
  }

  override handleInput(data: string) {
    if (this.closed || isKeyRelease(data)) return;
    this.fork = undefined;
    // Queued keys belong to their original editing context. In particular,
    // Enter must never send on launch or confirm a review before it appears.
    if (this.loading === "external") return;
    if (this.review) {
      this.review.handleInput(data);
      this.tui.requestRender();
      return;
    }
    const copy = (
      ["app.message.copy", "tui.input.copy", "app.clear"] as const
    ).some((key) => this.keys.matches(data, key));
    const copied = copy && this.selection.copy();
    this.selection.clear();
    if (copied) return;
    if (this.picker) {
      this.picker.handleInput(data);
      return;
    }
    if (this.loading) {
      this.deferredKeys.push(data);
      return;
    }
    this.alert = "";
    if (this.collect(data)) return;
    if (this.onExtensionShortcut?.(data)) {
      this.editing.dismiss();
      return;
    }
    const menu = this.menu.handleInput(data);
    if (menu === "none" && pasteKey(data, this.keys)) {
      this.paste();
      return;
    }
    this.editing.dismiss();
    if (menu === "handled") return;
    this.dispatchKey(data, menu === "submit");
  }

  private dispatchKey(data: string, command: boolean) {
    const follow = this.keys.matches(data, "app.message.followUp");
    // Alt+Enter defaults to follow-up, but can be the user's submit or newline key.
    if (
      follow &&
      (this.keys.matches(data, "tui.input.submit") ||
        this.keys.matches(data, "tui.input.newLine"))
    ) {
      this.editKey(data);
      return;
    }
    if (command || follow) {
      this.submit(follow);
      return;
    }
    if (this.historyKey(data) || this.appKey(data)) return;
    this.editKey(data);
  }

  private historyKey(data: string) {
    const matches = (binding: Parameters<KeybindingsManager["matches"]>[1]) =>
      this.keys.matches(data, binding);
    if (
      matches("tui.editor.historyPrevious") ||
      matches("tui.editor.historyNext")
    ) {
      void this.browse(matches("tui.editor.historyPrevious")).catch(
        (error: unknown) => this.report(error),
      );
      return true;
    }
    const up = matchesKey(data, "ctrl+up");
    if (!up && !matchesKey(data, "ctrl+down")) return false;
    if (
      matches("tui.altScreen.previousPrompt") ||
      matches("tui.altScreen.nextPrompt")
    ) {
      return false;
    }
    // Apply typing and Enter to the recalled draft, even on a cold scan.
    this.serialize(() => this.browse(up, true));
    return true;
  }

  private appKey(data: string) {
    if (this.keys.matches(data, "app.interrupt")) {
      const interrupt =
        this.onEscape ?? this.actionHandlers.get("app.interrupt");
      interrupt?.();
      return true;
    }
    if (this.keys.matches(data, "app.exit") && !this.getText()) {
      const exit = this.onCtrlD ?? this.actionHandlers.get("app.exit");
      exit?.();
      return true;
    }
    for (const [key, handler] of this.actionHandlers) {
      if (key === "app.exit" || !this.keys.matches(data, key)) continue;
      if (key === "app.editor.external") {
        this.openExternal(handler);
        return true;
      }
      const before = this.getText();
      handler();
      if (key === "app.clear" && before && !this.getText()) {
        this.editing.cleared = true;
      }
      return true;
    }
    if (this.offer && this.reviewKey && matchesKey(data, "alt+a")) this.offer();
    else if (matchesKey(data, "alt+s")) this.button("stash");
    else if (matchesKey(data, "alt+h")) this.search();
    else return false;
    return true;
  }

  private editKey(data: string) {
    const keys = this.keys;
    if (keys.matches(data, "tui.input.tab")) {
      void this.menu.update(true).catch((error: unknown) => this.report(error));
      return;
    }
    const action = enter(data, keys, this.editing);
    if (action === "submit") this.submit(false);
    else if (action === "newline") {
      this.change(() => this.editing.insert(["\n"]));
    } else if (action) this.change(() => this.editing.apply(action));
    else if (keys.matches(data, "tui.editor.cursorUp")) {
      this.vertical(-1, false);
    } else if (keys.matches(data, "tui.editor.cursorDown")) {
      this.vertical(1, false);
    } else if (keys.matches(data, "tui.editor.pageUp")) this.vertical(-1, true);
    else if (keys.matches(data, "tui.editor.pageDown")) this.vertical(1, true);
    else {
      this.change(() => this.editingKeys.handle(data, keys, this.editing));
    }
  }
}
