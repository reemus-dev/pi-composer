import type {KeybindingsManager} from "@earendil-works/pi-coding-agent";
import {decodePrintableKey, matchesKey} from "@earendil-works/pi-tui";
import {replace, slice} from "./draft.js";
import type {Editing} from "./editing.js";
import {clean} from "./text.js";

const MOVES = [
  ["tui.editor.cursorLeft", "char", true],
  ["tui.editor.cursorRight", "char", false],
  ["tui.editor.cursorWordLeft", "word", true],
  ["tui.editor.cursorWordRight", "word", false],
  ["tui.editor.cursorLineStart", "line", true],
  ["tui.editor.cursorLineEnd", "line", false],
] as const;

const DELETIONS = [
  ["tui.editor.deleteCharBackward", "char", true],
  ["tui.editor.deleteCharForward", "char", false],
  ["tui.editor.deleteWordBackward", "word", true],
  ["tui.editor.deleteWordForward", "word", false],
  ["tui.editor.deleteToLineStart", "line", true],
  ["tui.editor.deleteToLineEnd", "line", false],
] as const;

const SHORTCUTS = [
  ["stash"],
  ["review"],
  ["history"],
  ["undo"],
  ["redo", "alt+r"],
  ["previousPrompt", "alt+shift+up"],
  ["nextPrompt", "alt+shift+down"],
] as const;

export function composerShortcut(data: string, keys: KeybindingsManager) {
  // Pi retains custom IDs in user bindings but resolves only its own actions.
  // Read at dispatch because /reload updates bindings after creating the editor.
  const user = keys.getUserBindings();

  for (const [action, fallback] of SHORTCUTS) {
    const binding = user[`composer.${action}`] ?? fallback;
    if (binding === undefined) continue;
    const options = Array.isArray(binding) ? binding : [binding];
    if (!options.some((key) => matchesKey(data, key))) continue;

    const claimed = Object.values(keys.getResolvedBindings()).flat();
    if (claimed.some((key) => key !== undefined && matchesKey(data, key))) {
      return;
    }
    return action;
  }
}

function printable(data: string) {
  if (matchesKey(data, "shift+space")) return " ";
  return decodePrintableKey(data) ?? (/^\P{Cc}/u.test(data) ? clean(data) : "");
}

export class EditingKeys {
  private backwards?: boolean;

  cancelJump() {
    this.backwards = undefined;
  }

  takeJump(data: string, keys: KeybindingsManager) {
    const backwards = this.backwards;
    this.cancelJump();
    if (backwards === undefined) return;
    if (
      keys.matches(data, "app.interrupt") ||
      keys.matches(data, "tui.editor.jumpForward") ||
      keys.matches(data, "tui.editor.jumpBackward")
    ) {
      return "cancel";
    }
    const text = printable(data);
    if (text) return {text, backwards};
  }

  handle(data: string, keys: KeybindingsManager, editing: Editing) {
    if (keys.matches(data, "tui.editor.jumpForward")) {
      this.backwards = false;
    } else if (keys.matches(data, "tui.editor.jumpBackward")) {
      this.backwards = true;
    } else if (keys.matches(data, "tui.editor.undo")) {
      editing.undoEdit();
    } else if (keys.matches(data, "tui.editor.yank")) {
      editing.yankEdit("latest");
    } else if (keys.matches(data, "tui.editor.yankPop")) {
      editing.yankEdit("older");
    } else {
      return this.edit(data, keys, editing);
    }
    return "cancel";
  }

  private edit(data: string, keys: KeybindingsManager, editing: Editing) {
    for (const [action, kind, backwards] of MOVES) {
      if (keys.matches(data, action)) {
        editing.move(editing.boundary(kind, backwards));
        return "cancel";
      }
    }
    for (const [action, kind, backwards] of DELETIONS) {
      if (keys.matches(data, action)) {
        editing.erase(kind, backwards);
        return "update";
      }
    }
    const text = printable(data);
    if (text) editing.insert([text], "typing");
    return text ? "update" : "cancel";
  }
}

export function enter(
  data: string,
  keys: KeybindingsManager,
  editing: Editing,
) {
  const submit = keys.matches(data, "tui.input.submit");
  const newline =
    !submit &&
    (keys.matches(data, "tui.input.newLine") ||
      ((data === "\n" || data === "\u001B\r" || data === "\u001B[13;2~") &&
        keys.getUserBindings()["tui.input.newLine"] === undefined));
  if (!newline && !submit) return;

  const {draft, cursor} = editing.current;
  const escaped = cursor > 0 && slice(draft, cursor - 1, cursor)[0] === "\\";
  if (escaped && submit) return replace(draft, cursor - 1, cursor, ["\n"]);
  if (
    escaped &&
    matchesKey(data, "enter") &&
    keys.getKeys("tui.input.submit").includes("shift+enter")
  ) {
    editing.apply(replace(draft, cursor - 1, cursor, []));
    return "submit";
  }

  return newline ? "newline" : "submit";
}
