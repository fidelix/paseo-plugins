import type { PluginTimelineTransformerContribution } from "@getpaseo/plugin/client";
import { GRILL_CARD_KIND, GRILL_CARD_VERSION } from "../shared/contract";
import { parseGrillMessage } from "../shared/parser";

type AssistantTransform = PluginTimelineTransformerContribution<"assistant_message">["transform"];

/**
 * Recognizes grill rounds in assistant messages (both streaming and complete) and replaces them
 * with the interactive `grill-round` timeline item while preserving intro and outro prose.
 */
export const transformGrillAssistantMessage: AssistantTransform = ({ item, phase }) => {
  const parsed = parseGrillMessage(item.text, {
    streaming: phase === "streaming",
    messageId: item.messageId,
  });
  if (!parsed) return;

  return {
    items: [
      {
        type: "plugin",
        kind: GRILL_CARD_KIND,
        version: GRILL_CARD_VERSION,
        data: parsed,
      },
    ],
  };
};
