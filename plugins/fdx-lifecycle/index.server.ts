import type { PluginHookContext, PluginServerContext } from "@getpaseo/plugin/server";
import { DEFAULT_LIFECYCLE_SETTINGS, lifecycleSettings } from "./shared/settings.js";
import { WRAP_UP_METADATA_KEY, readWrapUpState, type WrapUpState } from "./shared/wrap-up.js";
import { contextPointer, contextToolFor } from "./server/context-tool.js";
import { effectiveParent, findWorkspace, inheritedDomainPatch, loadProjectContext, type ProjectContext } from "./server/context.js";
import { checkOpenFollowUps } from "./server/archive-check.js";
import { captureBaseline } from "./server/git.js";
import { GIT_BASELINE_KEY, WRAP_UP_POINTER, wrapUpToolFor } from "./server/wrap-up-tool.js";

type PaseoApi = PluginHookContext["paseo"];

/**
 * Claude Code defers MCP tools behind tool search and lists them by name only, so Claude agents
 * get a one-line pointer to each tool. Other providers load the descriptions, which hold the rules.
 * Drop this once Paseo ships per-tool alwaysLoad (getpaseo/paseo#11802).
 */
function defersTools(provider: string): boolean {
  return provider === "claude" || provider.startsWith("claude/");
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([promise.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
}

/** Known domains for the tool description; best effort, so a slow daemon never delays the session. */
async function domainsFor(paseo: PaseoApi, workspaceId: string) {
  const empty: Pick<ProjectContext, "declaredDomains" | "usedDomains"> = { declaredDomains: [], usedDomains: [] };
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
  const settings = server.registerSettings(lifecycleSettings);
  const readTrackStage = async (): Promise<boolean> => {
    try {
      const state = await settings.read();
      return state.status === "ready" ? state.values.trackStage : DEFAULT_LIFECYCLE_SETTINGS.trackStage;
    } catch {
      return DEFAULT_LIFECYCLE_SETTINGS.trackStage;
    }
  };

  const offOpen = server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    if (request.background || request.purpose === "history") return;
    const trackStage = await readTrackStage();
    const tools = [...request.tools, wrapUpToolFor(readTrackStage)];
    const pointers = [WRAP_UP_POINTER];
    if (request.workspaceId) {
      tools.push(
        contextToolFor(await domainsFor(paseo, request.workspaceId), {
          trackStage,
          isStageTrackingEnabled: readTrackStage,
        }),
      );
      pointers.push(contextPointer(trackStage));
    }
    if (!defersTools(request.provider)) return { ...request, tools };
    return { ...request, tools, appendSystemPrompt: [...(request.appendSystemPrompt ?? []), pointers.join("\n")] };
  });

  // What was already uncommitted or unpushed when the agent started is not the agent's to clean up.
  const offCreate = server.addHook("agent.create.after", async ({ agent }, { paseo }) => {
    if (agent.background) return;
    const baseline = await captureBaseline(agent.cwd);
    if (baseline) await paseo.agents.ref(agent.id).setMetadata({ [GIT_BASELINE_KEY]: { ...baseline } });
  });

  const offWorkspace = server.addHook("workspace.create.after", async ({ workspace }, { paseo }) => {
    const child = await findWorkspace(paseo, workspace.id);
    const parentId = child ? effectiveParent(child) : null;
    if (!child || !parentId) return;
    const patch = inheritedDomainPatch(child, await findWorkspace(paseo, parentId), new Date().toISOString());
    if (patch) await paseo.workspaces.ref(child.id).setMetadata(patch);
  });

  // A new turn the card did not start means the user moved on: retire the card's buttons.
  // Follow-ups sent from the card already marked it `continued`.
  const offTurn = server.addHook("agent.turn.before", async ({ agent }, { paseo }) => {
    const state = readWrapUpState(agent.metadata);
    if (state?.status !== "ready") return;
    const next: WrapUpState = { ...state, status: "superseded", at: new Date().toISOString() };
    await paseo.agents.ref(agent.id).setMetadata({ [WRAP_UP_METADATA_KEY]: next });
  });

  // Hosts before Paseo 0.22 do not have this hook.
  let offArchive = () => {};
  try {
    offArchive = server.addHook("workspace.archive.before", async ({ workspace }, { paseo }) => {
      const warnings = await checkOpenFollowUps(paseo, workspace.id);
      return warnings.length > 0 ? { warnings } : undefined;
    });
  } catch {
    // Everything else still works.
  }

  return () => {
    offArchive();
    offOpen();
    offCreate();
    offWorkspace();
    offTurn();
  };
}
