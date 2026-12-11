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
 * Backwards-compatible fallback for historical `grill_round` tool calls recorded before
 * server-side `agent.turn.after` timeline delivery (`delivery: "timeline"`).
 * New calls carry `delivery: "timeline"` and are appended as first-class plugin timeline items
 * after the turn finishes so Paseo's `collapseTurns` mode never hides them inside tool folds
 * and expanded/full views never render duplicate cards.
 */
export const transformGrillToolCall: ToolCallTransform = ({ item }) => {
  if (item.status !== "completed" || !isGrillToolName(item.name)) return;
  const detail = (item.detail ?? {}) as { input?: unknown; output?: unknown };
  const receipt = findGrillReceipt(detail.output ?? item.output) ?? findGrillReceipt(item);
  if (!receipt || receipt.delivery === "timeline") return;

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
