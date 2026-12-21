import {hash} from "node:crypto";
import {
  type ExtensionAPI,
  type ExtensionContext,
  parseSkillBlock,
} from "@earendil-works/pi-coding-agent";
import type {TUI} from "@earendil-works/pi-tui";
import type {Draft} from "./draft.js";
import {Composer} from "./editor.js";
import {saveInvocation} from "./history.js";
import {ICONS} from "./icons.js";
import {visiblePrompt} from "./message.js";
import {settingsPanel} from "./settings-ui.js";
import {settings} from "./settings.js";

/**
 * Pi reloads even module-level state, but the terminal survives. This one-shot
 * handoff is tied to that terminal and the confirmed destination session.
 */
const HANDOFF = Symbol.for("pi-composer:handoff");

type Terminal = TUI & {
  [HANDOFF]?: {
    file?: string;
    reason: string;
    previous: ReturnType<Composer["handoff"]>;
    fork?: {text: string; draft: Draft};
  };
};

function messageText(
  content: string | readonly ({type: "text"; text: string} | {type: "image"})[],
) {
  if (typeof content === "string") return content;
  return content
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("");
}

function loadSettings(ctx: ExtensionContext) {
  return settings(ctx.cwd, (message) => ctx.ui.notify(message, "warning"));
}

export default function composer(pi: ExtensionAPI) {
  let editor: Composer | undefined;
  let target: string | undefined;
  let terminal: Terminal | undefined;
  let forkId: string | undefined;

  // Live Markdown has no entry ID. Remember only text backed by image blocks.
  const live = new Set<string>();
  let context: ExtensionContext | undefined;

  pi.registerCommand("composer-settings", {
    description: "Adjust Composer for all conversations or this project",
    async handler(_args, ctx) {
      if (ctx.mode !== "tui") return;
      const current = loadSettings(ctx);
      const apply = () => editor?.setIcons(ICONS[current.effective]);
      apply();
      await ctx.ui.custom<void>((tui, theme, _keys, done) =>
        settingsPanel(tui, theme, current, apply, done),
      );
    },
  });

  pi.registerCommand("composer-history", {
    description: "Search and reuse messages from this project or all projects",
    handler: () => {
      editor?.search();
      return Promise.resolve();
    },
  });

  pi.registerMarkdownTransformer?.(
    (text, {messageId}) => {
      if (!text.includes("Image paths (Pi Composer):")) return text;
      if (!messageId) {
        return visiblePrompt(
          text,
          live.has(hash("sha256", text)),
          context?.ui.theme,
        );
      }

      const entry = context?.sessionManager.getEntry(messageId);
      const content =
        entry?.type === "message" && entry.message.role === "user"
          ? entry.message.content
          : undefined;

      return visiblePrompt(
        text,
        Array.isArray(content) && content.some((p) => p.type === "image"),
        context?.ui.theme,
      );
    },
    {messageTypes: ["user"]},
  );

  pi.on("session_start", (event, ctx) => {
    if (ctx.mode !== "tui") return;
    context = ctx;
    live.clear();

    ctx.ui.setEditorComponent((tui, theme, keys) => {
      terminal = tui;
      editor?.close();
      editor = new Composer(tui, theme, keys, ctx, () => pi.getCommands());
      editor.setIcons(ICONS[loadSettings(ctx).effective]);
      return editor;
    });

    // Pi first copies the previous editor's text, then writes selectedText.
    if (!terminal || !editor) return;

    const state = terminal[HANDOFF];
    delete terminal[HANDOFF];

    if (
      state &&
      state.reason === event.reason &&
      state.file === ctx.sessionManager.getSessionFile()
    ) {
      editor.inherit(state.previous, event.reason === "reload");
      editor.fork = state.fork;
    }
  });

  pi.on("session_before_fork", ({entryId, position}) => {
    forkId = position === "before" ? entryId : undefined;
  });

  pi.on("session_shutdown", async ({reason, targetSessionFile}, ctx) => {
    if (reason !== "quit" && terminal && editor) {
      const file =
        reason === "reload"
          ? ctx.sessionManager.getSessionFile()
          : targetSessionFile;
      terminal[HANDOFF] = {reason, file, previous: editor.handoff()};
      if (reason === "fork" && forkId) {
        const entry = ctx.sessionManager.getEntry(forkId);
        if (entry?.type === "message" && entry.message.role === "user") {
          const text = messageText(entry.message.content);
          const draft = await editor.entry(forkId);
          if (draft) terminal[HANDOFF].fork = {text, draft};
        }
      }
    }

    forkId = undefined;
    terminal = undefined;
    editor?.close();
    editor = undefined;
    target = undefined;
    live.clear();
    context = undefined;
  });

  pi.on("input", async (event, ctx) => {
    const result = editor?.submissions.input(event);
    if (!result) await editor?.submissions.remember(event);

    if (result?.action === "restore") {
      editor?.restoreRejected(result.draft);
      ctx.ui.notify(
        "Could not confirm attachment delivery. Review the restored draft before sending.",
        "error",
      );
      return {action: "handled"};
    }

    return result;
  });

  pi.on("message_start", ({message}, ctx) => {
    if (!editor || message.role !== "user") return;
    const {content} = message;
    const text = messageText(content);

    const count =
      typeof content === "string"
        ? 0
        : content.filter((p) => p.type === "image").length;

    if (text.includes("Image paths (Pi Composer):")) {
      const key = hash("sha256", parseSkillBlock(text)?.userMessage ?? text);
      if (count) live.add(key);
      else live.delete(key);
    }

    const delivered = editor.recorded(text, count);
    if (delivered) saveInvocation(pi, delivered.draft, message.timestamp, text);

    if (delivered?.omitted) {
      ctx.ui.notify(
        "Pi omitted an image. Check the attachments before continuing.",
        "warning",
      );
    }
  });

  pi.on("agent_settled", (_event, ctx) => {
    if (!ctx.hasPendingMessages()) editor?.submissions.release("settled");
  });

  pi.on("session_before_tree", ({preparation}) => {
    target = preparation.targetId;
  });

  pi.on("session_tree", async () => {
    const id = target;
    target = undefined;
    if (id) await editor?.restoreTree(id);
  });
}
