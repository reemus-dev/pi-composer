import type {Theme} from "@earendil-works/pi-coding-agent";
import {
  type Component,
  getKeybindings,
  matchesKey,
  truncateToWidth,
  type TUI,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import {ICONS, type IconStyle} from "./icons.js";
import type {Scope, settings} from "./settings.js";

const LABELS = {unicode: "Unicode", nerd: "Nerd Font"};
type Target = {row: number; left: number; right: number; run: () => void};

export function settingsPanel(
  tui: TUI,
  theme: Theme,
  current: ReturnType<typeof settings>,
  apply: () => void,
  close: () => void,
): Component {
  let scope: Scope = "global";
  let error = "";
  const targets: Target[] = [];
  let hover: Target["run"] | undefined;
  let footerRow = -1;

  function save(value?: IconStyle) {
    try {
      current.save(scope, value);
    } catch {
      error = "Could not save. Check pi-composer.json and its permissions.";
      return;
    }
    error = "";
    apply();
  }

  function switchStyle() {
    save(current[scope] === "unicode" ? "nerd" : "unicode");
  }

  function switchScope() {
    scope = scope === "global" ? "project" : "global";
    error = "";
  }

  function source() {
    if (current.environment !== undefined) {
      return `Environment sets ${LABELS[current.effective]}.`;
    }
    if (current.override !== undefined) {
      return scope === "global"
        ? `This project uses ${LABELS[current.project]}.`
        : `Global: ${LABELS[current.global]}.`;
    }
    if (scope === "global" && current.global !== current.fallback) {
      return `Reset to ${LABELS[current.fallback]}.`;
    }
    if (scope === "global" && current.fallback === "nerd") {
      return "PI_NERD_FONTS=1 → Nerd Font";
    }
    return "Check for missing or uneven icons.";
  }

  const muted = (text: string) => theme.fg("muted", text);
  const accent = (text: string) => theme.fg("accent", theme.bold(text));
  const border = (text: string) => theme.fg("border", text);
  const divider = (text: string) => theme.fg("borderMuted", text);

  const hint = (key: string, label: string) =>
    theme.fg("accent", key) + (label ? " " + muted(label) : "");

  function preview(width: number) {
    if (error) {
      const parts = wrapTextWithAnsi(error, width);
      return Array.from({length: 3}, (_, index) =>
        theme.fg("error", parts[index] ?? ""),
      );
    }
    const lines = [muted(source())];
    for (const option of ["unicode", "nerd"] as const) {
      const i = ICONS[option];
      const sample = `${LABELS[option].padEnd(11)}${i.review} ${i.undo} ${i.redo} ${i.stash} ${i.restore} ${i.history}  ${i.image} ${i.paste}  ${i.focus} ${i.checked} ${i.unchecked}`;
      lines.push(
        theme.fg(current[scope] === option ? "accent" : "muted", sample),
      );
    }
    return lines;
  }

  function footer(row: number, left: number, width: number) {
    footerRow = row;
    const compact = width < 37;
    const gap = width >= 82 ? 3 : 2;
    let line = "";
    function prepend(text: string, run: () => void, alignLeft = false) {
      const size = visibleWidth(text);
      const room = width - visibleWidth(line) - size;
      if (room < (line ? gap : 0)) return;
      const x = left + (alignLeft ? 0 : room - (line ? gap : 0));
      targets.push({row, left: x, right: x + size, run});
      const label = hover === run ? theme.bg("selectedBg", text) : text;
      line = label + (line ? " ".repeat(alignLeft ? room : gap) + line : "");
    }
    prepend(hint("Esc", width >= 75 ? "Close" : ""), close);
    const reset = scope === "global" ? "Reset" : "Inherit";
    prepend(hint("R", compact ? "" : reset), save);
    prepend(hint("Tab", compact ? "" : "Scope"), switchScope);
    prepend(hint("←→", "Switch"), switchStyle, true);
    return " ".repeat(width - visibleWidth(line)) + line;
  }

  return {
    invalidate() {},
    handleInput(data) {
      hover = undefined;
      error = "";
      const kb = getKeybindings();
      if (kb.matches(data, "tui.select.cancel")) {
        close();
      } else if (matchesKey(data, "tab")) {
        switchScope();
      } else if (matchesKey(data, "r") || matchesKey(data, "shift+r")) {
        save();
      } else if (
        matchesKey(data, "left") ||
        matchesKey(data, "right") ||
        kb.matches(data, "tui.select.confirm") ||
        data === " "
      ) {
        switchStyle();
      }
    },
    handleMouse(event) {
      const target = targets.find(
        ({row, left, right}) =>
          event.y === row && event.x >= left && event.x < right,
      );
      if (event.type === "move") {
        const next = event.y === footerRow ? target?.run : undefined;
        const render = hover !== next;
        hover = next;
        return {handled: true, render};
      }
      if (event.type === "click" && event.button === "left") target?.run();
      return {
        handled: true,
        focus: event.type === "press" && event.button === "left",
      };
    },
    render(columns) {
      targets.length = 0;
      const width = Math.max(1, Math.min(columns - 4, 86));
      const left = Math.max(0, Math.floor((columns - width) / 2));
      const inset = " ".repeat(left);
      const spacious = tui.terminal.rows >= 28;
      const tabsLeft = left + Math.max(0, width - 16);
      const title = width >= 28 ? accent("Composer") + " " : "";
      const gap = Math.max(0, tabsLeft - left - visibleWidth(title) - 1);
      const global = scope === "global";
      const header =
        border("─".repeat(Math.max(0, left - 1)) + (left ? " " : "")) +
        title +
        border("─".repeat(gap) + (width > 16 ? " " : "")) +
        (global ? accent("Global") : muted("Global")) +
        divider(" │ ") +
        (global ? muted("Project") : accent("Project")) +
        border(" " + "─".repeat(Math.max(0, columns - left - width - 1)));
      targets.push({
        row: 0,
        left: tabsLeft + (global ? 9 : 0),
        right: tabsLeft + (global ? 16 : 6),
        run: switchScope,
      });

      const padding = spacious ? [""] : [];
      const rows = [truncateToWidth(header, columns), ...padding];
      const add = (text: string) =>
        rows.push(inset + truncateToWidth(text, width));
      const style = current[scope];
      const value = LABELS[style];
      const split = width >= 76;
      const fieldWidth = split ? Math.floor(width / 2) : width;
      const offset = Math.max(
        3,
        Math.min(29, Math.max(18, fieldWidth - 23), fieldWidth - 11),
      );
      const label = truncateToWidth(
        theme.fg("accent", ICONS[current.effective].focus + " ") + "Icon style",
        offset - 1,
      );
      const inherited = !global && current.override === undefined;
      const field =
        inherited && fieldWidth - offset >= value.length + 10
          ? value.padEnd(Math.min(14, fieldWidth - offset - 9)) +
            muted("inherited")
          : value;
      const line = label + " ".repeat(offset - visibleWidth(label)) + field;
      targets.push({
        row: rows.length,
        left: left + offset,
        right: left + fieldWidth,
        run: switchStyle,
      });
      const setting = theme.bg(
        "selectedBg",
        line + " ".repeat(Math.max(0, fieldWidth - visibleWidth(line))),
      );
      const separator = divider(" │  ");
      const detailWidth = split
        ? width - fieldWidth - visibleWidth(separator)
        : width;
      const details = preview(detailWidth);
      if (split) {
        const empty = " ".repeat(fieldWidth);
        for (const [index, detail] of details.entries()) {
          add((index === 0 ? setting : empty) + separator + detail);
        }
      } else {
        add(setting);
        rows.push(...padding);
        for (const detail of details) add(detail);
      }
      rows.push(...padding);
      if (spacious) rows.push(divider("─".repeat(columns)));
      add(footer(rows.length, left, width));
      if (spacious) rows.push(border("─".repeat(columns)));
      return rows;
    },
  };
}
