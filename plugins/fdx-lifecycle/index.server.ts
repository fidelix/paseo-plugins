import type { PluginServerContext } from "@getpaseo/plugin/server";
import { WRAP_UP_METADATA_KEY, readWrapUpState, type WrapUpState } from "./shared/wrap-up.js";
import { WRAP_UP_INSTRUCTIONS, wrapUpTool } from "./server/wrap-up-tool.js";

/**
 * Cursor's SDK only takes a system prompt that replaces its whole harness prompt, so appended
 * instructions are withheld there; the tool description carries the same guidance.
 */
function acceptsAppendedInstructions(provider: string): boolean {
  return !provider.startsWith("cursor");
}

export default function contribute(server: PluginServerContext) {
  const offOpen = server.addHook("agent.open.before", async ({ request }) => {
    if (request.background) return;
    return {
      ...request,
      tools: [...request.tools, wrapUpTool],
      appendSystemPrompt: acceptsAppendedInstructions(request.provider)
        ? [...(request.appendSystemPrompt ?? []), WRAP_UP_INSTRUCTIONS]
        : request.appendSystemPrompt,
    };
  });

  // A new turn the card did not start means the user moved on: retire the card's buttons.
  const offTurn = server.addHook("agent.turn.before", async ({ agent }, { paseo }) => {
    const state = readWrapUpState(agent.metadata);
    if (state?.status !== "ready") return;
    const next: WrapUpState = { ...state, status: "superseded", at: new Date().toISOString() };
    await paseo.agents.ref(agent.id).setMetadata({ [WRAP_UP_METADATA_KEY]: next });
  });

  return () => {
    offOpen();
    offTurn();
  };
}
