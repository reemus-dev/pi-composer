import type {KeybindingsManager} from "@earendil-works/pi-coding-agent";
import {
  type AutocompleteItem,
  type AutocompleteProvider,
  type EditorTheme,
  SelectList,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from "@earendil-works/pi-tui";
import {plain, replace, slice, type Snapshot} from "./draft.js";
import {graphemes} from "./text.js";

type Options = {
  get: () => Snapshot;
  apply: (snapshot: Snapshot) => void;
  render: () => void;
  theme: EditorTheme;
  keys: KeybindingsManager;
};

type Menu = {
  list: SelectList;
  command: boolean;
  accept: (item: AutocompleteItem) => boolean;
};

/** A trigger such as `@` that an accepted item left out of the draft. */
type OmittedTrigger = {
  text: string;
  start: number;
  /** Draft text up to the end of the item. Completion continues after it. */
  completed: string;
};

export function coordinates({draft, cursor}: Snapshot) {
  const before = plain(slice(draft, 0, cursor));
  return {
    line: before.split("\n").length - 1,
    col: before.length - before.lastIndexOf("\n") - 1,
  };
}

function triggered(before: string, provider: AutocompleteProvider) {
  const token =
    /(?:^|[\s、。，．：；！？（）［］｛｝“”‘’…—])[([{<`]*(?:@"[^"]*|([^\s/])[^\s、。，．：；！？（）［］｛｝“”‘’…—]*)$/u.exec(
      before,
    );
  if (!token) return false;

  const symbol = token[1];
  return (
    !symbol ||
    symbol === "@" ||
    symbol === "#" ||
    provider.triggerCharacters?.includes(symbol)
  );
}

/**
 * Returns the draft as the provider completed it, so completion can continue
 * inside an accepted directory. Returns undefined once typing or deletion ends
 * the item or changes the text up to its end.
 */
function withTrigger(
  {draft, cursor}: Snapshot,
  {text, start, completed}: OmittedTrigger,
): Snapshot | undefined {
  const token = plain(slice(draft, start, cursor));
  if (
    !plain(slice(draft, 0, cursor)).startsWith(completed) ||
    !/^(?:"[^"]*|[^\s、。，．：；！？（）［］｛｝“”‘’…—]*)$/u.test(token)
  ) {
    return;
  }

  return {
    draft: replace(draft, start, start, [text]).draft,
    cursor: cursor + text.length,
  };
}

function withoutTrigger(
  {draft, cursor}: Snapshot,
  text: string,
  start: number,
): Snapshot {
  return {
    draft: replace(draft, start, start + text.length, []).draft,
    cursor: cursor - text.length,
  };
}

function query(
  snapshot: Snapshot,
  provider: AutocompleteProvider,
  force: boolean,
) {
  const {line, col} = coordinates(snapshot);
  const lines = plain(snapshot.draft).split("\n");
  const before = lines[line]?.slice(0, col) ?? "";

  const slash = line === 0 && before.trimStart().startsWith("/");
  const name = slash && !before.trimStart().includes(" ");
  const files = force && !name;

  if (!files && !slash && !triggered(before, provider)) return;
  if (
    files &&
    provider.shouldTriggerFileCompletion?.(lines, line, col) === false
  ) {
    return;
  }

  return {lines, line, col, name, files};
}

function boundary(text: string, offset: number) {
  return (
    offset === text.length ||
    graphemes.segment(text).containing(offset)?.index === offset
  );
}

/**
 * Turns the provider's result into an edit of the draft.
 *
 * Pi replaces the prefix and may absorb a closing quote. Labels in the returned
 * text don't identify chips, so the edit leaves chips alone.
 */
function edit(
  snapshot: Snapshot,
  prefix: string,
  result: ReturnType<AutocompleteProvider["applyCompletion"]>,
): Snapshot | undefined {
  const {draft, cursor} = snapshot;
  const start = cursor - prefix.length;
  const before = plain(slice(draft, 0, cursor));
  if (
    start < 0 ||
    !before.endsWith(prefix) ||
    slice(draft, start, cursor).some((part) => typeof part !== "string")
  ) {
    return;
  }

  const left = before.slice(0, before.length - prefix.length);
  let right = plain(draft).slice(before.length);
  const text = result.lines.join("\n");
  let end = cursor;
  if (!text.endsWith(right) && right.startsWith('"') && /^@?"/u.test(prefix)) {
    right = right.slice(1);
    end++;
  }

  const limit = text.length - right.length;
  if (!text.startsWith(left) || !text.endsWith(right) || limit < left.length) {
    return;
  }

  const line = result.lines[result.cursorLine];
  if (
    line === undefined ||
    result.cursorCol < 0 ||
    result.cursorCol > line.length
  ) {
    return;
  }
  const offset = result.lines
    .slice(0, result.cursorLine)
    .reduce((n, value) => n + value.length + 1, result.cursorCol);
  if (
    offset < left.length ||
    offset > limit ||
    !boundary(before, left.length) ||
    !boundary(text, offset)
  ) {
    return;
  }

  const next = replace(draft, start, end, [text.slice(left.length, limit)]);
  return {draft: next.draft, cursor: start + offset - left.length};
}

export class Completion {
  maxVisible = 5;
  private readonly options: Options;
  private provider?: AutocompleteProvider;
  private menu?: Menu;
  private request?: AbortController;
  private forced = false;
  private omitted?: OmittedTrigger;

  constructor(options: Options) {
    this.options = options;
  }

  setProvider(provider: AutocompleteProvider) {
    this.cancel();
    this.provider = provider;
  }

  get active() {
    return this.menu !== undefined;
  }

  /** Closes the menu and forgets the accepted item. Only typing continues it. */
  cancel() {
    this.close();
    this.omitted = undefined;
  }

  private close() {
    this.request?.abort();
    this.request = undefined;
    this.menu = undefined;
    this.forced = false;
  }

  async update({force = false} = {}) {
    const provider = this.provider;
    if (!provider) return;

    const original = this.options.get();
    const restored = this.omitted && withTrigger(original, this.omitted);
    if (!restored) this.omitted = undefined;
    const snapshot = restored ?? original;
    const context = query(snapshot, provider, force || this.forced);
    if (!context) {
      this.close();
      return;
    }
    const {lines, line, col, name, files} = context;

    // Keep the list visible. Aborting invalidates its accept callback immediately.
    this.request?.abort();
    this.forced = files;
    this.request = new AbortController();
    const {signal} = this.request;

    const current = () => {
      const {draft, cursor} = this.options.get();
      return (
        !signal.aborted &&
        draft === original.draft &&
        cursor === original.cursor
      );
    };

    let suggestions;
    try {
      suggestions = await provider.getSuggestions(lines, line, col, {
        signal,
        force: files,
      });
    } catch {
      if (signal.aborted) return;
    }

    if (!current()) return;
    if (!suggestions || suggestions.items.length === 0) {
      this.close();
      this.options.render();
      return;
    }

    const {items, prefix} = suggestions;
    const accept = (item: AutocompleteItem) => {
      if (!current()) return false;
      this.close();
      const result = provider.applyCompletion(lines, line, col, item, prefix);
      const next = edit(snapshot, prefix, result);
      if (next) this.apply(next, snapshot.cursor - prefix.length, item);
      return next !== undefined;
    };

    const first = items[0];
    if (force && files && items.length === 1 && first) {
      accept(first);
    } else {
      this.show(items, prefix, name, accept);
    }

    this.options.render();
  }

  /**
   * Applies an edit that inserted `item` at `start`, leaving out any trigger.
   *
   * Pi 1.11 marks the `@` of file items this way because its file tools read a
   * leading `@` as part of the path. Pi 1.10 marks nothing and its tools strip
   * it.
   */
  private apply(edited: Snapshot, at: number, item: AutocompleteItem) {
    const {omitted} = this;

    // The provider may complete only the end of a token whose trigger is back.
    let completed = edited;
    let start = at;
    if (omitted && omitted.start < at) {
      completed = withoutTrigger(edited, omitted.text, omitted.start);
      start -= omitted.text.length;
    }

    const {trigger, value} = item;
    const inserted = plain(slice(completed.draft, start, completed.cursor));
    if (!trigger || !inserted.startsWith(trigger)) {
      this.options.apply(completed);
      return;
    }

    completed = withoutTrigger(completed, trigger, start);
    // Changing the draft cancels completion, so remember the trigger afterwards.
    this.options.apply(completed);
    this.omitted = {
      text: trigger,
      start,
      // Without the space after a file, so Backspace can resume the search.
      completed:
        plain(slice(completed.draft, 0, start)) +
        inserted.slice(trigger.length, value.length),
    };
  }

  private show(
    items: AutocompleteItem[],
    prefix: string,
    name: boolean,
    accept: Menu["accept"],
  ) {
    const list = new SelectList(
      items,
      this.maxVisible,
      this.options.theme.selectList,
    );

    const exact = items.findIndex((item) => item.value === prefix);
    list.setSelectedIndex(
      exact < 0
        ? items.findIndex((item) => item.value.startsWith(prefix))
        : exact,
    );

    list.onSelect = (item) => {
      accept(item);
    };

    this.menu = {list, command: name && prefix.startsWith("/"), accept};
  }

  handleInput(data: string): "handled" | "submit" | "none" {
    const menu = this.menu;
    if (!menu) return "none";

    const {keys} = this.options;
    if (keys.matches(data, "tui.select.cancel")) {
      this.close();
    } else if (
      keys.matches(data, "tui.select.up") ||
      keys.matches(data, "tui.select.down") ||
      keys.matches(data, "tui.select.pageUp") ||
      keys.matches(data, "tui.select.pageDown")
    ) {
      menu.list.handleInput(data);
    } else {
      const tab = keys.matches(data, "tui.input.tab");
      if (
        !tab &&
        !keys.matches(data, "tui.select.confirm") &&
        !keys.matches(data, "app.message.followUp")
      ) {
        return "none";
      }

      const item = menu.list.getSelectedItem();
      if (item && menu.accept(item) && !tab && menu.command) return "submit";
    }
    return "handled";
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    return this.menu?.list.handleMouse(event);
  }

  render(width: number) {
    return this.menu?.list.render(width) ?? [];
  }
}
