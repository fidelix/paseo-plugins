import type { PluginHookContext } from "@getpaseo/plugin/server";
type PaseoApi = PluginHookContext["paseo"];
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { WRAP_UP_METADATA_KEY, readWrapUpState, type WrapUpState } from "./shared/wrap-up.js";
import { contextInstructions, contextTool } from "./server/context-tool.js";
import { findWorkspace, loadProjectContext, type ProjectContext } from "./server/context.js";
import { WRAP_UP_INSTRUCTIONS, wrapUpTool } from "./server/wrap-up-tool.js";

/**
 * Cursor's SDK only takes a system prompt that replaces its whole harness prompt, so appended
 * instructions are withheld there; the tool descriptions carry the same guidance.
 */
function acceptsAppendedInstructions(provider: string): boolean {
  return !provider.startsWith("cursor");
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

/** Known domains for the instructions; best effort, so a slow daemon never delays the session. */
async function domainsFor(paseo: PaseoApi, workspaceId: string | null) {
  const empty: Pick<ProjectContext, "declaredDomains" | "usedDomains"> = { declaredDomains: [], usedDomains: [] };
  if (!workspaceId) return empty;
  const loaded = await withTimeout(
    (async () => {
      const own = await findWorkspace(paseo, workspaceId);
      return own ? loadProjectContext(paseo, own) : null;
    })(),
    3000,
  );
  return loaded ?? empty;
}

export default function contribute(server: PluginServerContext) {
  const offOpen = server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    if (request.background || request.purpose === "history") return;
    const tools = [...request.tools, wrapUpTool];
    if (request.workspaceId) tools.push(contextTool);
    if (!acceptsAppendedInstructions(request.provider)) return { ...request, tools };
    const instructions = [WRAP_UP_INSTRUCTIONS];
    if (request.workspaceId) instructions.push(contextInstructions(await domainsFor(paseo, request.workspaceId)));
    return { ...request, tools, appendSystemPrompt: [...(request.appendSystemPrompt ?? []), ...instructions] };
  });

  // A new turn the card did not start means the user moved on: retire the card's buttons.
  // Follow-ups sent from the card already marked it `continued`.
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
