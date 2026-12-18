import {
  fauxAssistantMessage,
  fauxProvider,
  type FauxResponseFactory,
} from "@earendil-works/pi-ai";
import type {ExtensionAPI} from "@earendil-works/pi-coding-agent";

// oxlint-disable-next-line import/no-default-export -- Pi loads extension factories by default export.
export default function sample(pi: ExtensionAPI) {
  if (
    process.env.COMPOSER_DEMO !== process.cwd() ||
    process.env.HOME !== process.cwd()
  ) {
    throw new Error("Use mise run demo -- --sample in an isolated workspace.");
  }
  const provider = fauxProvider({tokensPerSecond: 5});
  pi.registerProvider(provider.provider);
  const reply: FauxResponseFactory = ({messages}) => {
    provider.appendResponses([reply]);
    const message = messages.findLast((item) => item.role === "user");
    const count = Array.isArray(message?.content)
      ? message.content.filter((block) => block.type === "image").length
      : 0;
    return fauxAssistantMessage(
      `Offline demo · Received your message with ${count} image${count === 1 ? "" : "s"}.`,
    );
  };
  provider.setResponses([reply]);
}
