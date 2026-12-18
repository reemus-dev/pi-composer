import type {ExtensionAPI} from "@earendil-works/pi-coding-agent";
import {Composer} from "./editor.js";
import {visiblePrompt} from "./message.js";

export default function composer(pi: ExtensionAPI) {
  let editor: Composer | undefined;
  let target: string | undefined;

  pi.registerMarkdownTransformer(visiblePrompt, {messageTypes: ["user"]});
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    ctx.ui.setEditorComponent((tui, theme, keys) => {
      editor?.close();
      editor = new Composer(tui, theme, keys, ctx);
      return editor;
    });
  });
  pi.on("session_shutdown", () => {
    editor?.close();
    editor = undefined;
    target = undefined;
  });

  pi.on("input", (event, ctx) => {
    const result = editor?.submissions.input(event);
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
    if (editor.recorded(text, count)) {
      ctx.ui.notify(
        "Pi omitted an image. Check the attachments before continuing.",
        "warning",
      );
    }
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
