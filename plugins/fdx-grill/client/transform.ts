import type { PluginTimelineTransformerContribution } from "@getpaseo/plugin/client";
import {
  GRILL_CARD_KIND,
  GRILL_CARD_VERSION,
  buildGrillCardFromTool,
  findGrillReceipt,
  isGrillToolName,
} from "../shared/contract";

type ToolCallTransform = PluginTimelineTransformerContribution<"tool_call">["transform"];

/**
 * Swaps a completed `grill_round` tool call for the interactive grill card.
 * Running or failed calls keep Paseo's native tool row so validation retries stay readable.
 */
export const transformGrillToolCall: ToolCallTransform = ({ item }) => {
  if (item.status !== "completed" || !isGrillToolName(item.name)) return;
  const detail = (item.detail ?? {}) as { input?: unknown; output?: unknown };
  const receipt = findGrillReceipt(detail.output ?? item.output) ?? findGrillReceipt(item);
  if (!receipt) return;

  const card = buildGrillCardFromTool(detail.input ?? item.input, receipt);
  if (!card) return;

  return {
    items: [
      {
        type: "plugin",
        kind: GRILL_CARD_KIND,
        version: GRILL_CARD_VERSION,
        data: JSON.parse(JSON.stringify(card)),
      },
    ],
  };
};
