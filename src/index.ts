import {
  type ExtensionAPI,
  type ExtensionContext,
  parseSkillBlock,
} from "@earendil-works/pi-coding-agent";
import {Composer} from "./editor.js";
import {saveInvocation} from "./history.js";
import {visiblePrompt} from "./message.js";

export default function composer(pi: ExtensionAPI) {
  let editor: Composer | undefined;
  let target: string | undefined;

  // Live Markdown has no entry ID. Remember only text backed by image blocks.
  const live = new Set<string>();
  let context: ExtensionContext | undefined;
  pi.registerMarkdownTransformer(
    (text, {messageId}) => {
      if (!messageId) {
        return visiblePrompt(text, live.has(text), context?.ui.theme);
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
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    context = ctx;
    ctx.ui.setEditorComponent((tui, theme, keys) => {
      editor?.close();
      editor = new Composer(tui, theme, keys, ctx, () => pi.getCommands());
      return editor;
    });
  });
  pi.on("session_shutdown", () => {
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
        "Attachment references changed. Review the restored draft before sending.",
        "error",
      );
      return {action: "handled"};
    }
    return result;
  });
  pi.on("before_agent_start", (event) => {
    if (event.messageType === "user") editor?.submissions.started(event.prompt);
  });
  pi.on("message_start", ({message}, ctx) => {
    if (!editor || message.role !== "user") return;
    const {content} = message;
    const text =
      typeof content === "string"
        ? content
        : content
            .filter((p) => p.type === "text")
            .map((p) => p.text)
            .join("");
    const count =
      typeof content === "string"
        ? 0
        : content.filter((p) => p.type === "image").length;
    if (count) live.add(parseSkillBlock(text)?.userMessage ?? text);
    const delivered = editor.recorded(text, count);
    if (delivered) saveInvocation(pi, delivered.draft, message.timestamp, text);
    if (delivered?.omitted) {
      ctx.ui.notify(
        "Pi omitted an image. Check the attachments before continuing.",
        "warning",
      );
    }
  });

  pi.on("agent_settled", () => {
    editor?.submissions.clearText();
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
