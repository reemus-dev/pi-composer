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
  ProcessTerminal,
  StdinBuffer,
  truncateToWidth,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import {type Action, Border} from "./border.js";
import {Completion, coordinates} from "./completion.js";
import {Cycling} from "./cycling.js";
import {type Draft, numbered, plain, type Snapshot} from "./draft.js";
import {append, Editing, end} from "./editing.js";
import {History} from "./history.js";
import {ICONS, type Icons} from "./icons.js";
import {composerShortcut, EditingKeys, enter} from "./keys.js";
import {Layout} from "./layout.js";
import {clipboard, pastedText, PasteError} from "./media.js";
import {runsCommand, Submissions, submissionText} from "./message.js";
import {Picker} from "./picker.js";
import {preview} from "./preview.js";
import {Review} from "./review.js";
import {Selection} from "./selection.js";
import {clean} from "./text.js";
import {
  type Choices,
  externalEdit,
  liveEdit,
  pasteText,
  reviewDraft,
  SubmitHandler,
} from "./transfer.js";

// Terminals wrap pasted text in these markers.
const START = "\u001B[200~";
const END = "\u001B[201~";

type Frame = {draft: Draft; width: number; layout: Layout; hasPaths: boolean};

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

  /** Original draft for the text Pi writes after `/fork`. */
  fork?: {text: string; draft: Draft};

  private cycle?: Cycling;
  private panel?: Picker | Review;

  private frame?: Frame;
  private width = 80;
  /** First visible draft row. */
  private first = 0;
  /**
   * Layout last scrolled by a drag. The view stays put instead of following the
   * cursor until the layout changes or the next key or edit clears this.
   */
  private scrolled?: Layout;
  /** Row where the autocomplete list starts, below its divider. */
  private menuStart = 0;
  /** Row of the draft's top border, below any panel, preview or menu. */
  private top = 0;
  /** Number of draft rows shown. */
  private visible = 1;
  /** Column that vertical movement returns to after a shorter row. */
  private column?: number;

  private alert = "";

  private liveEdit?: {label: string};
  private readonly submitHandler = new SubmitHandler();
  private readonly external = new AsyncLocalStorage<{
    original: Snapshot;
    edit: Awaited<ReturnType<typeof externalEdit>>;
  }>();
  /** Set only while Pi's submit or follow-up handler runs. */
  private outgoing?: {text: string; draft: Draft; follow: boolean};
  /**
   * Ignores submit and confirm keys after an external edit, until the returned
   * draft first renders and then for a short time.
   */
  private suppressConfirmUntil?: "first-render" | number;
  private pairedRead?: Snapshot;

  private readonly input = new StdinBuffer();
  private collecting = false;
  /** Set while an asynchronous change runs, and says what happens to input. */
  private busy?: "deferInput" | "ignoreInput";
  private readonly deferredKeys: string[] = [];
  private closed = false;

  constructor(
    tui: TUI,
    theme: EditorTheme,
    keys: KeybindingsManager,
    ctx: ExtensionContext,
    private readonly commands: ExtensionAPI["getCommands"],
  ) {
    super(tui, theme, keys, {paddingX: 0, embedWorkingStatus: true});
    this.ctx = ctx;
    this.selection = new Selection(tui);
    this.submissions = new Submissions(commands);
    this.keys = keys;

    this.input.on("data", (key) => this.key(key));
    this.input.on("paste", (text) => {
      this.collecting = false;
      this.key(START + text + END);
    });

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
    this.liveEdit = undefined;
    this.selection.clear();
    this.input.destroy();
    this.clearHover();
    this.cycle?.stop();
    this.panel?.dispose();
    this.menu.cancel();
  }

  // ─── Pi's editor interface ───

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
    return this.menu.active || !!this.panel;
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
    const external = this.external.getStore();
    if (external) return external.edit.text;

    if (this.outgoing?.follow) {
      this.outgoing.follow = false;
      return this.outgoing.text;
    }

    const current = this.editing.current;
    // Pi restores the queue by reading the draft and writing the combined
    // string synchronously. This also covers interruptions outside key handlers.
    this.pairedRead = current;
    queueMicrotask(() => {
      this.pairedRead = undefined;
    });
    return plain(current.draft, "expanded");
  }

  override setText(text: string) {
    if (!text && this.submitHandler.clearingCommand()) return;
    const external = this.external.getStore();
    if (external) {
      this.external.exit(() =>
        this.serialize(async () => {
          const result = await external.edit.read(text, this.ctx.cwd);
          if (this.closed) return;
          this.suppressConfirmUntil = "first-render";
          if (!result) return;

          if (this.editing.current !== external.original) {
            throw new Error("Draft changed. External edit not applied.");
          }
          if (result.items.length > 0) this.attach(result, "externalEdit");
          else this.change(() => this.editing.apply(end(result.literal())));
        }, "ignoreInput"),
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
    } else if (text === plain(current.draft, "expanded")) {
      return;
    } else if (value && this.pairedRead === current) {
      const retrieved = this.submissions.retrieve(text, current.draft);
      // Pi has already emptied its queue. Undo must not discard the only copy.
      this.pairedRead = undefined;
      this.change(() => this.editing.reset(retrieved));
      return;
    }

    this.pairedRead = undefined;
    if (draft.length === 0 && current.draft.length === 0) return;
    this.change(() => this.editing.apply(end(draft)));
  }

  override insertTextAtCursor(text: string) {
    this.change(() => this.editing.insert([clean(text)]));
  }

  // ─── Submitted and restored drafts ───

  override addToHistory(text: string) {
    // Ignore transcript replays. Only the submit callback has the original draft.
    if (this.outgoing?.text !== text) return;

    const name = /^\/(\S+)/u.exec(text)?.[1];
    const command =
      text.startsWith("!") ||
      (name !== undefined &&
        this.commands().some(
          (item) => item.name === name && item.source === "extension",
        ));

    this.prompts.remember(this.outgoing.draft, command);
  }

  recorded(text: string, count: number) {
    const delivered = this.submissions.delivered(text, count);
    if (delivered) this.prompts.recorded(delivered.draft);
    else if (count === 0) this.prompts.recorded([text]);

    return delivered;
  }

  restoreRejected(draft: Draft) {
    const next = append(this.editing.current.draft, draft);
    this.change(() => this.editing.reset(next));
  }

  handoff() {
    return {
      current: this.editing.current,
      recent: this.prompts.recent,
      submissions: this.submissions,
    };
  }

  inherit(previous: ReturnType<Composer["handoff"]>, reload: boolean) {
    const {current, recent, submissions} = previous;
    if (reload) {
      this.prompts.recent.push(...recent);
      this.submissions.adopt(submissions);
    }

    if (
      clean(plain(current.draft, "expanded")) !==
      clean(plain(this.editing.current.draft, "expanded"))
    ) {
      return;
    }

    this.liveEdit = undefined;
    this.editing.reset();
    this.editing.current = {
      ...current,
      stash: reload ? current.stash : undefined,
    };
    this.pairedRead = undefined;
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

  // ─── Draft changes ───

  private stopCycling() {
    this.cycle?.stop();
    this.cycle = undefined;
  }

  private resetHints() {
    this.scrolled = undefined;
    this.selection.clear();
    this.alert = "";
    this.column = undefined;
    this.clearHover();
    this.editingKeys.cancelJump();
  }

  /**
   * Runs an edit, then updates everything that depends on the draft.
   *
   * Autocomplete follows only typing and deletion, which return `update`. Any
   * other edit closes it.
   */
  private change(action: () => void | "update" | "cancel") {
    const before = this.editing.current.draft;
    this.resetHints();
    const update = action() === "update";
    const changed = this.editing.current.draft !== before;

    if (changed) {
      this.stopCycling();
      this.onChange?.(this.getText());
    }

    if (!update) {
      this.menu.cancel();
    } else if (changed) {
      void this.menu.update().catch((error: unknown) => this.report(error));
    }

    this.tui.requestRender();
  }

  private report(error: unknown) {
    this.alert = clean(
      error instanceof Error ? error.message : String(error),
    ).replaceAll("\n", " ");
    this.tui.requestRender();
  }

  // ─── Rendering ───

  private icons = ICONS.unicode;

  setIcons(icons: Icons) {
    this.icons = icons;
    this.frame = undefined;
    this.tui.requestRender();
  }

  private geometry() {
    const {draft} = this.editing.current;
    if (this.frame?.draft !== draft || this.frame.width !== this.width) {
      this.frame = {
        draft,
        width: this.width,
        layout: new Layout(draft, this.width, this.icons),
        hasPaths: draft.some((part) => {
          if (typeof part !== "string" && part.type !== "paste") return false;
          return /\.(?:png|jpe?g|webp|gif|bmp)\b/iu.test(
            typeof part === "string" ? part : part.text,
          );
        }),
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
    if (this.suppressConfirmUntil === "first-render") {
      this.suppressConfirmUntil = performance.now() + 150;
    }

    if (this.liveEdit) {
      const theme = this.ctx.ui.theme;
      return [
        this.border.render(
          width,
          0,
          undefined,
          theme,
          this.borderColor,
          false,
          this.icons,
        ),
        theme.fg("muted", truncateToWidth(this.liveEdit.label, width)),
        this.renderBottomBorder(width, 0),
      ];
    }

    if (this.panel instanceof Review) {
      const rows = this.panel.render(width, 1);
      if (this.alert) {
        rows.push(
          this.ctx.ui.theme.fg("error", truncateToWidth(this.alert, width)),
        );
      }
      return [...rows, this.renderBottomBorder(width, 0)];
    }

    const layout = this.geometry();
    const {cursor, selected} = this.editing.current;
    const {row} = layout.position(cursor);

    const max = Math.max(5, Math.floor(this.tui.terminal.rows * 0.3));
    this.visible = Math.min(max, layout.height);
    this.first = Math.max(
      0,
      Math.min(this.first, layout.height - this.visible),
    );

    // Keep the next click on the row the user saw, even after clearing the selection.
    if (this.scrolled !== layout) {
      this.first = Math.max(row - this.visible + 1, Math.min(this.first, row));
    }

    const above =
      this.panel?.render(width, this.focused, this.visible + 2) ??
      this.above(width);
    this.menuStart = above.length + 1;

    if (this.menu.active) {
      above.push(
        this.ctx.ui.theme.fg("borderMuted", "─".repeat(width)),
        ...this.menu.render(width),
      );
    }
    this.top = above.length;

    this.selection.update(
      {
        layout,
        x: 0,
        y: this.top + 1,
        first: this.first,
        height: this.visible,
        scroll: (first) => {
          this.scrolled = layout;
          this.first = first;
        },
      },
      this.panel?.surface,
    );

    if (this.panel && !this.getText() && !this.border.indicator) {
      return [...above, this.renderBottomBorder(width, 0)];
    }

    return [
      ...above,
      this.border.render(
        width,
        this.first,
        this.panel ? undefined : this.editing,
        this.ctx.ui.theme,
        this.borderColor,
        this.frame?.hasPaths ?? false,
        this.icons,
      ),
      ...layout.render({
        theme: this.ctx.ui.theme,
        firstRow: this.first,
        count: this.visible,
        caret: this.panel
          ? undefined
          : {offset: cursor, selected: !!selected, focused: this.focused},
        selection: this.selection.range(layout),
      }),
      this.renderBottomBorder(width, layout.height - this.first - this.visible),
    ];
  }

  // ─── Mouse ───

  private clearHover() {
    if (!this.border.hover) return;
    this.border.hover = undefined;
    clearTimeout(this.hintTimer);
    process.stdin.off("data", this.dismissHover);
  }

  private readonly dismissHover = () => {
    this.clearHover();
    this.tui.requestRender();
  };

  override handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (this.border.hover && (event.type !== "move" || event.y !== this.top)) {
      this.dismissHover();
    }

    if (this.liveEdit || this.busy === "ignoreInput") return {handled: true};
    if (event.type === "press" || event.type === "click") {
      this.editingKeys.cancelJump();
      this.suppressConfirmUntil = undefined;
    }

    if (this.panel instanceof Review) return this.panel.handleMouse(event);

    const y = event.y - this.top;
    const selection = this.selection.handleMouse(event);
    if (selection) return selection;

    if (this.panel) {
      if (y < 0 || this.editing.current.draft.length === 0) {
        return this.panel.handleMouse(event);
      }
      if (y === 0 || event.type !== "click" || event.button !== "left") return;
      this.closePanel();
    }

    if (y < 0 && event.y >= this.menuStart) {
      return this.menu.handleMouse({...event, y: event.y - this.menuStart});
    }

    return this.draftMouse(event, y);
  }

  private draftMouse(event: TuiMouseEvent, y: number) {
    const action = y === 0 ? this.border.hit(event.x) : undefined;
    if (event.type === "move") {
      const changed = this.border.hover !== action;
      this.clearHover();
      if (action) {
        this.border.hover = action;
        // Pi consumes mouse input before extension listeners and sends no leave.
        // Clear before the next input. A move on the toolbar renews the hover.
        if (this.tui.terminal instanceof ProcessTerminal) {
          process.stdin.prependOnceListener("data", this.dismissHover);
        }
        this.hintTimer = setTimeout(this.dismissHover, 2000);
      }
      return {handled: true, render: changed};
    }

    if (event.type !== "click" || event.button !== "left" || this.busy) {
      return;
    }

    if (action) this.button(action);
    else if (y > 0 && y <= this.visible) this.clickDraft(event.x, y - 1);
    return {handled: true, focus: true};
  }

  private clickDraft(column: number, visibleRow: number) {
    const layout = this.geometry();
    const row = this.first + visibleRow;
    const cursor = layout.offset(row, column);

    const margin = Math.min(2, Math.floor(this.visible / 3));
    if (
      row !== layout.position(this.editing.current.cursor).row &&
      ((visibleRow < margin && this.first > 0) ||
        (visibleRow >= this.visible - margin &&
          this.first + this.visible < layout.height))
    ) {
      this.first = row - Math.floor(this.visible / 2);
    }

    this.change(() => this.editing.move(cursor));
  }

  private button(action: Action) {
    if (action === "history") {
      this.search();
      return;
    }
    if (action === "review") {
      this.reviewPaths();
      return;
    }

    this.change(() => {
      if (action === "undo") this.editing.undoEdit();
      else if (action === "redo") this.editing.redoEdit();
      else this.editing.toggleStash();
    });
  }

  // ─── History and vertical movement ───

  private async browse(older: boolean, scope: Cycling["scope"] = "branch") {
    if (this.cycle?.scope !== scope) {
      if (!older) return;
      const original = this.cycle?.original ?? this.editing.current;
      this.stopCycling();
      this.cycle = new Cycling(this.prompts, original, scope);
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

  private closePanel() {
    this.panel?.dispose();
    this.panel = undefined;
    this.resetHints();
    this.tui.requestRender();
  }

  private openPanel(panel: Picker | Review) {
    this.menu.cancel();
    this.stopCycling();
    this.resetHints();
    this.panel = panel;
    this.tui.requestRender();
  }

  search() {
    if (this.closed || this.panel || this.busy || this.liveEdit) return;
    const {draft} = this.editing.current;

    this.openPanel(
      new Picker(
        this.tui,
        this.ctx.ui.theme,
        this.prompts,
        draft.length > 0,
        this.keys,
        this.selection,
        this.icons,
        (result) => {
          this.closePanel();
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
      ),
    );
  }

  private vertical(direction: "up" | "down", by: "row" | "page") {
    const layout = this.geometry();
    const {cursor} = this.editing.current;
    const {row, column} = layout.position(cursor);
    const older = direction === "up";
    const edge = older ? row === 0 : row === layout.height - 1;

    if (by === "row" && edge) {
      if (this.cycle || (older && cursor === 0)) {
        void this.browse(older, this.cycle?.scope).catch((error: unknown) =>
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
    const distance = by === "page" ? this.visible : 1;
    const target = older ? row - distance : row + distance;
    this.change(() => this.editing.move(layout.offset(target, goal)));
    this.column = goal;
  }

  // ─── Live external editing ───

  beginExternalEdit(label: string) {
    if (this.closed || this.liveEdit || this.panel) return;
    if (this.busy || this.collecting || this.outgoing) return;

    this.stopCycling();
    this.menu.cancel();
    this.resetHints();
    const edit = {label: clean(label).replaceAll("\n", " ")};
    this.liveEdit = edit;
    this.tui.requestRender();

    // A queue retrieval invalidates the snapshot, not the input lock. Enter
    // must not submit the restored messages before the other editor sees them.
    const original = this.editing.current;
    return liveEdit(original, {
      valid: () => this.liveEdit === edit && this.editing.current === original,
      finish: (snapshot) => {
        if (this.liveEdit !== edit) return;
        this.liveEdit = undefined;
        if (snapshot) this.change(() => this.editing.apply(snapshot));
        else this.tui.requestRender();
      },
      submit: (draft, follow, ready) => this.submitDraft(draft, follow, ready),
    });
  }

  // ─── Submission ───

  private submit(follow = false) {
    if (this.disableSubmit || !this.onSubmit) return;

    try {
      const pending = this.submitDraft(this.editing.current.draft, follow);
      if (pending) this.serialize(() => pending);
    } catch (error) {
      this.report(error);
    }
  }

  private submitDraft(draft: Draft, follow: boolean, ready?: () => boolean) {
    const original = this.editing.current;

    // Check before registering an image receipt or clearing the native draft.
    const dispatch = (
      message: string | Awaited<ReturnType<Submissions["prepare"]>>,
    ) => {
      if ((ready && !ready()) || this.editing.current !== original) {
        throw new Error("Draft changed. Review it before sending.");
      }
      const handler = follow
        ? this.actionHandlers.get("app.message.followUp")
        : undefined;
      const submit = this.onSubmit;
      if (
        this.closed ||
        this.disableSubmit ||
        !submit ||
        (ready && follow && !handler)
      ) {
        throw new Error("Submission unavailable.");
      }

      const send = (text: string) => {
        const command = ready && runsCommand(text, !!handler, this.commands);
        this.liveEdit = undefined;
        this.change(() => this.editing.reset());
        this.outgoing = {text, draft, follow: !!handler};
        try {
          const queued = this.submitHandler.invoke(
            handler ?? submit.bind(this, text),
            command && !handler ? text : undefined,
          );
          if (ready && !command) return queued;
          void queued.catch((error: unknown) => {
            if (command) this.ctx.ui.notify(String(error), "error");
            else this.report(error);
          });
        } finally {
          this.outgoing = undefined;
        }
      };
      if (typeof message === "string") return send(message);
      return this.submissions.submit(message, !this.ctx.isIdle(), send);
    };

    const text = submissionText(draft);
    if (text !== undefined) {
      if (!text && !ready) return;
      if (!text) throw new Error("Message is empty.");
      return dispatch(text);
    }

    this.stopCycling();
    return this.submissions.prepare(draft).then(dispatch);
  }

  // ─── Asynchronous changes ───

  private serialize(
    run: () => Promise<void>,
    mode: "deferInput" | "ignoreInput" = "deferInput",
  ) {
    this.busy = mode;
    this.menu.cancel();

    void run().then(
      () => this.resume("succeeded"),
      (error: unknown) => {
        this.resume("failed");
        this.report(error);
      },
    );
  }

  private resume(outcome: "succeeded" | "failed") {
    this.busy = undefined;
    if (this.closed) return;

    const pending = this.deferredKeys.splice(0);
    for (const key of pending) {
      if (
        outcome === "failed" &&
        (this.keys.matches(key, "tui.input.submit") ||
          this.keys.matches(key, "app.message.followUp"))
      ) {
        continue;
      }
      this.key(key);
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
      this.external.run({original, edit}, handler);
    }, "ignoreInput");
  }

  private attach(result: Choices, source: "externalEdit" | "draftReview") {
    const original = this.editing.current;
    const finish = (selected: ReadonlySet<number>) => {
      this.serialize(async () => {
        const draft = await result.apply(selected);
        if (this.closed) return;
        this.closePanel();

        if (this.editing.current !== original) {
          throw new Error("Draft changed. Attachments not applied.");
        }
        if (source === "externalEdit" || selected.size > 0) {
          this.change(() => this.editing.apply(end(draft)));
        }
      }, "ignoreInput");
    };

    this.openPanel(
      new Review(
        this.tui,
        this.ctx.ui.theme,
        this.keys,
        result.items,
        this.icons,
        finish,
      ),
    );
  }

  private reviewPaths() {
    const original = this.editing.current;
    this.serialize(async () => {
      const result = await reviewDraft(original.draft, this.ctx.cwd);
      if (this.closed || original !== this.editing.current) return;

      if (result.items.length === 0) {
        throw new Error("No local image paths found.");
      }
      this.attach(result, "draftReview");
    }, "ignoreInput");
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
        this.editing.paste(value, draft);
      });
    });
  }

  // ─── Keyboard ───

  override handleInput(data: string) {
    if (this.closed || isKeyRelease(data)) return;

    // ProcessTerminal already delivers individual keys and complete pastes.
    // Only reframe split or combined chunks from other callers.
    if (
      !this.collecting &&
      data.startsWith(START) &&
      data.indexOf(END) === data.length - END.length
    ) {
      this.key(data);
      return;
    }

    if (this.collecting || data.includes(START)) {
      if (this.collecting && this.keys.matches(data, "app.clear")) {
        this.input.clear();
        this.collecting = false;
        return;
      }

      this.input.process(data);
      if (data.lastIndexOf(START) > data.lastIndexOf(END)) {
        this.collecting = true;
      }
      return;
    }

    this.key(data);
  }

  private confirms(data: string) {
    if (this.panel instanceof Review) {
      return (
        matchesKey(data, "enter") ||
        this.keys.matches(data, "tui.select.confirm")
      );
    }
    return (
      this.keys.matches(data, "tui.input.submit") ||
      this.keys.matches(data, "app.message.followUp")
    );
  }

  /**
   * Whether to ignore an extra Return from quitting the external editor. Any
   * other key ends the suppression.
   *
   * Pi restarts terminal input before drawing the returned draft.
   */
  private suppressesConfirm(data: string) {
    const until = this.suppressConfirmUntil;
    if (until === undefined) return false;

    const waiting = until === "first-render" || performance.now() < until;
    if (waiting && this.confirms(data)) return true;

    this.suppressConfirmUntil = undefined;
    return false;
  }

  private key(data: string) {
    if (this.closed || this.busy === "ignoreInput") return;

    if (this.liveEdit) {
      this.liveKey(data);
      return;
    }
    if (this.suppressesConfirm(data)) return;

    if (this.busy) {
      this.deferredKeys.push(data);
      return;
    }

    this.alert = "";
    if (this.panel instanceof Review) {
      this.panel.handleInput(data);
      this.tui.requestRender();
      return;
    }

    const copy = (
      ["app.message.copy", "tui.input.copy", "app.clear"] as const
    ).some((key) => this.keys.matches(data, key));
    const copied = copy && this.selection.copy();
    this.selection.clear();
    if (copied) return;

    this.scrolled = undefined;
    if (this.panel) {
      this.panel.handleInput(data);
      return;
    }

    if (data.startsWith(START)) {
      const text = pasteText(data.slice(START.length, -END.length));
      if (text) this.paste(text);
      return;
    }

    const jump = this.editingKeys.takeJump(data, this.keys);
    if (jump !== undefined) {
      if (jump !== "cancel") {
        this.change(() => this.editing.jump(jump.text, jump.backwards));
      }
      return;
    }

    if (this.onExtensionShortcut?.(data)) {
      this.editing.dismiss();
      return;
    }

    const menu = this.menu.handleInput(data);
    if (
      menu === "none" &&
      this.keys.matches(data, "app.clipboard.pasteImage")
    ) {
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

    const older = this.keys.matches(data, "tui.editor.historyPrevious");
    if (older || this.keys.matches(data, "tui.editor.historyNext")) {
      void this.browse(older).catch((error: unknown) => this.report(error));
      return;
    }

    if (this.appKey(data)) return;

    const action = composerShortcut(data, this.keys);
    if (action === "previousPrompt" || action === "nextPrompt") {
      // Apply typing and Enter to the recalled draft, even on a cold scan.
      this.serialize(() =>
        this.browse(action === "previousPrompt", "directory"),
      );
    } else if (action) {
      this.button(action);
    } else {
      this.editKey(data);
    }
  }

  private liveKey(data: string) {
    if (data.startsWith(START) || this.onExtensionShortcut?.(data)) return;
    this.appKey(data);
  }

  private appKey(data: string) {
    if (this.keys.matches(data, "app.interrupt")) {
      const interrupt =
        this.onEscape ?? this.actionHandlers.get("app.interrupt");
      interrupt?.();
      return true;
    }

    if (this.keys.matches(data, "app.exit") && !this.getText()) {
      if (this.liveEdit) return true;
      const exit = this.onCtrlD ?? this.actionHandlers.get("app.exit");
      exit?.();
      return true;
    }

    for (const [key, handler] of this.actionHandlers) {
      if (key === "app.exit" || !this.keys.matches(data, key)) continue;
      if (
        this.liveEdit &&
        (key === "app.clear" ||
          key === "app.message.followUp" ||
          key === "app.editor.external")
      ) {
        return true;
      }
      if (key === "app.editor.external") {
        this.openExternal(handler);
        return true;
      }
      handler();
      return true;
    }
    return false;
  }

  private editKey(data: string) {
    const keys = this.keys;
    if (keys.matches(data, "tui.input.tab")) {
      void this.menu
        .update({force: true})
        .catch((error: unknown) => this.report(error));
      return;
    }

    const action = enter(data, keys, this.editing);
    if (action === "submit") {
      this.submit();
    } else if (action === "newline") {
      this.change(() => this.editing.insert(["\n"]));
    } else if (action) {
      this.change(() => this.editing.apply(action));
    } else if (keys.matches(data, "tui.editor.cursorUp")) {
      this.vertical("up", "row");
    } else if (keys.matches(data, "tui.editor.cursorDown")) {
      this.vertical("down", "row");
    } else if (keys.matches(data, "tui.editor.pageUp")) {
      this.vertical("up", "page");
    } else if (keys.matches(data, "tui.editor.pageDown")) {
      this.vertical("down", "page");
    } else {
      this.change(() => this.editingKeys.handle(data, keys, this.editing));
    }
  }
}
