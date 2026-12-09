import type { PluginServerContext } from "@getpaseo/plugin/server";
import { searchGrillAnswersRpc } from "./shared/contract";
import { GRILL_SYSTEM_PROMPT, grillRoundTool } from "./server/grill-tool";
import { handleTurnBefore } from "./server/hooks";

export default function contribute(server: PluginServerContext) {
  server.handle(searchGrillAnswersRpc, async () => ({ items: [] }));

  const offOpen = server.addHook("agent.open.before", async ({ request }) => {
    if (request.background || request.purpose === "history") return;
    return {
      ...request,
      tools: [...request.tools, grillRoundTool],
      appendSystemPrompt: [...(request.appendSystemPrompt ?? []), GRILL_SYSTEM_PROMPT],
    };
  });

  const offTurnBefore = server.addHook("agent.turn.before", handleTurnBefore);

  return () => {
    offTurnBefore();
    offOpen();
  };
}
