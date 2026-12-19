import {stripTerminalSequences} from "@earendil-works/pi-tui";

export const graphemes = new Intl.Segmenter();
export const words = new Intl.Segmenter(undefined, {granularity: "word"});

// [UNTIL] Pi requires Node 24 or later, where RegExp.escape is available.
export function escapePattern(text: string) {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

export function clean(text: string) {
  return stripTerminalSequences(text.replaceAll(/\r\n?/gu, "\n"))
    .replaceAll("\t", "    ")
    .replaceAll(/[^\P{Cc}\n]/gu, "");
}
