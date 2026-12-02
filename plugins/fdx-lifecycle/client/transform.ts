import type { PluginTimelineTransformerContribution } from "@getpaseo/plugin/client";
import {
  WRAP_UP_KIND,
  WRAP_UP_VERSION,
  findReceipt,
  isWrapUpToolName,
  parseWrapUpInput,
  type WrapUpCard,
} from "../shared/wrap-up";

type ToolCallTransform = PluginTimelineTransformerContribution<"tool_call">["transform"];

/**
 * Swaps a finished `wrap_up` call for the card. A running call, or one the tool refused, keeps
 * Paseo's own tool row so the agent's retry stays readable.
 */
export const transformWrapUpCall: ToolCallTransform = ({ item }) => {
  if (item.status !== "completed" || !isWrapUpToolName(item.name)) return;
  const detail = item.detail as { input?: unknown; output?: unknown };
  const input = parseWrapUpInput(detail.input ?? item.input);
  const receipt = findReceipt(detail.output ?? item.output) ?? findReceipt(item);
  if (!input || !receipt) return;
  const data: WrapUpCard = { ...input, ...receipt };
  return {
    items: [
      {
        type: "plugin",
        kind: WRAP_UP_KIND,
        version: WRAP_UP_VERSION,
        data: JSON.parse(JSON.stringify(data)),
      },
    ],
  };
};
