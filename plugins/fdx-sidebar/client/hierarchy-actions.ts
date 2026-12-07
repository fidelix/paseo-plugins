import type { AgentRef, PluginPaseoApi, WorkspaceRef } from "@getpaseo/plugin/client";
import { useEffect, useRef } from "react";
import { planArchiveWithDescendants } from "../shared/forest-engine";
import {
  buildDetachParentPatch,
  buildParentWorkspacePatch,
  buildResetParentPatch,
} from "../shared/metadata-keys";
import { getFdxSidebarApi } from "./extension-api";
import type { LocalAgentSummary } from "./agent-tree";
import type { SidebarForestNode } from "./use-project-forest";

/** Explicitly parents `child` under `parentWorkspaceId` in Paseo `workspace.metadata`. */
export async function setWorkspaceParentMetadata(
  paseo: PluginPaseoApi,
  child: WorkspaceRef,
  parentWorkspaceId: string,
): Promise<void> {
  await paseo.workspaces.ref(child).setMetadata(buildParentWorkspacePatch(parentWorkspaceId));
}

/** Explicitly detaches `workspace` to root (`fdx.detached: true`) in Paseo `workspace.metadata`. */
export async function detachWorkspaceToRoot(
  paseo: PluginPaseoApi,
  workspace: WorkspaceRef,
): Promise<void> {
  await paseo.workspaces.ref(workspace).setMetadata(buildDetachParentPatch());
}

/** Clears explicit parenting overrides so Paseo's native `parentWorkspace` takes over again. */
export async function resetWorkspaceParentMetadata(
  paseo: PluginPaseoApi,
  workspace: WorkspaceRef,
): Promise<void> {
  await paseo.workspaces.ref(workspace).setMetadata(buildResetParentPatch());
}

/** Detaches every attached local subagent inside a workspace via `paseo.agents.ref(agent).detach()`. */
export async function detachLocalSubAgents(
  paseo: PluginPaseoApi,
  subAgents: readonly AgentRef[],
): Promise<number> {
  let detached = 0;
  for (const agent of subAgents) {
    await paseo.agents.ref(agent).detach();
    detached += 1;
  }
  return detached;
}

/**
 * Safe parent archive option 1: "Archive only this (promote N children)".
 * 1. Detaches every direct child workspace to root (`fdx.detached: true`) so none are orphaned.
 * 2. Detaches any attached local subagents so none remain trapped.
 * 3. Archives only the target workspace.
 */
export async function archiveWorkspacePromoteChildren(
  paseo: PluginPaseoApi,
  node: SidebarForestNode,
  attachedSubAgents: readonly AgentRef[],
): Promise<void> {
  for (const child of node.children) {
    // Only touch children on the same host (metadata is host-local).
    if (child.workspace.hostId === node.workspace.hostId) {
      await paseo.workspaces.ref(child.workspace.reference).setMetadata(buildDetachParentPatch());
    }
  }
  if (attachedSubAgents.length > 0) {
    await detachLocalSubAgents(paseo, attachedSubAgents);
  }
  const result = await paseo.workspaces.ref(node.workspace.reference).archive();
  if (result.error) throw new Error(result.error);
}

/** Returns true when a workspace or any of its live local agents is currently running/initializing. */
export function isWorkspaceNodeRunning(
  node: SidebarForestNode,
  localAgentSummaries: ReadonlyMap<string, LocalAgentSummary>,
): boolean {
  return (
    node.workspace.urgency === "running" ||
    localAgentSummaries.get(node.workspace.key)?.hasRunningAgent === true
  );
}

export interface ArchiveWithDescendantsResult {
  readonly archived: number;
  readonly skippedRunning: number;
}

/**
 * Safe parent archive option 2: "Archive with descendants".
 * Respects the rendered sidebar hierarchy (`node.children`) and archives only non-running
 * workspaces bottom-up (deepest first). Running workspaces are kept alive and promoted or
 * re-parented if their immediate sidebar parent is archived.
 */
export async function archiveWorkspaceWithDescendants(
  paseo: PluginPaseoApi,
  node: SidebarForestNode,
  localAgentSummaries: ReadonlyMap<string, LocalAgentSummary>,
): Promise<ArchiveWithDescendantsResult> {
  const plan = planArchiveWithDescendants(node, (candidate) =>
    isWorkspaceNodeRunning(candidate, localAgentSummaries),
  );

  // Promote/re-parent surviving running descendants first so none are orphaned when a parent archives.
  for (const promotion of plan.promotions) {
    const patch =
      promotion.newParent && promotion.child.workspace.hostId === promotion.newParent.workspace.hostId
        ? buildParentWorkspacePatch(promotion.newParent.workspace.id)
        : buildDetachParentPatch();
    await paseo.workspaces.ref(promotion.child.workspace.reference).setMetadata(patch);
  }

  for (const target of plan.toArchive) {
    const attached = localAgentSummaries.get(target.workspace.key)?.attachedSubAgents ?? [];
    for (const agent of attached) {
      try {
        await paseo.agents.ref(agent).detach();
      } catch {
        // Best-effort detach before archiving.
      }
    }
    const result = await paseo.workspaces.ref(target.workspace.reference).archive();
    if (result.error) {
      throw new Error(`${target.workspace.title}: ${result.error}`);
    }
  }

  return {
    archived: plan.toArchive.length,
    skippedRunning: plan.skippedRunning.length,
  };
}

export interface HierarchyActionCallbacks {
  readonly paseo: PluginPaseoApi;
  readonly localAgentSummaries: ReadonlyMap<string, LocalAgentSummary>;
  readonly getParentProjectKey?: (parentWorkspaceKey: string) => string | null;
  readonly onOpenSetParentPicker: (workspaceKey: string) => void;
  readonly onNotify: (message: string, variant?: "success" | "error") => void;
  readonly onClearLegacyParent?: (workspaceKey: string) => void;
}

/**
 * Dogfoods `FDX Sidebar Extension API v1` (`registerWorkspaceAction`) by registering
 * our Orca parenting and local subagent actions directly into the workspace `⋯` menu:
 * - `Set parent…`
 * - `Detach to root`
 * - `Reset parent to automatic`
 * - `Detach N local subagents`
 *
 * Because these register through Extension API v1, BOTH the current `WorkspaceActionsMenu`
 * AND Hover Card v2 / Mobile long-press sheet inherit them automatically.
 */
export function useRegisterHierarchyActions(callbacks: HierarchyActionCallbacks): void {
  const latest = useRef(callbacks);
  latest.current = callbacks;

  useEffect(() => {
    const api = getFdxSidebarApi();
    const disposers = [
      api.registerWorkspaceAction({
        id: "fdx.hierarchy.setParent",
        group: "hierarchy",
        order: 10,
        label: "Set parent…",
        icon: "GitFork",
        onSelect(ctx) {
          latest.current.onOpenSetParentPicker(ctx.workspaceKey);
        },
      }),
      api.registerWorkspaceAction({
        id: "fdx.hierarchy.detachToRoot",
        group: "hierarchy",
        order: 20,
        label: "Detach to root",
        icon: "Unlink2",
        isVisible: (ctx) => ctx.parentWorkspaceKey !== null,
        async onSelect(ctx) {
          const ref: WorkspaceRef = {
            kind: "workspace",
            hostId: ctx.hostId,
            id: ctx.workspaceId,
            key: ctx.workspaceKey,
          };
          await detachWorkspaceToRoot(latest.current.paseo, ref);
          latest.current.onClearLegacyParent?.(ctx.workspaceKey);
          const parentProjectKey = ctx.parentWorkspaceKey
            ? latest.current.getParentProjectKey?.(ctx.parentWorkspaceKey)
            : null;
          if (parentProjectKey && parentProjectKey !== ctx.projectKey) {
            latest.current.onNotify(`Detached — moved to project ${ctx.projectName}`, "success");
          } else {
            latest.current.onNotify("Detached to root", "success");
          }
        },
      }),
      api.registerWorkspaceAction({
        id: "fdx.hierarchy.resetParent",
        group: "hierarchy",
        order: 30,
        label: "Reset parent to automatic",
        icon: "RotateCcw",
        isVisible: (ctx) => ctx.fdx.parentWorkspaceId !== null || ctx.fdx.detached,
        async onSelect(ctx) {
          const ref: WorkspaceRef = {
            kind: "workspace",
            hostId: ctx.hostId,
            id: ctx.workspaceId,
            key: ctx.workspaceKey,
          };
          await resetWorkspaceParentMetadata(latest.current.paseo, ref);
          latest.current.onNotify("Reset parent to automatic", "success");
        },
      }),
      api.registerWorkspaceAction({
        id: "fdx.hierarchy.detachSubAgents",
        group: "hierarchy",
        order: 40,
        label: (ctx) => {
          const count =
            latest.current.localAgentSummaries.get(ctx.workspaceKey)?.attachedSubAgents.length ?? 0;
          return count === 1
            ? "Detach 1 local subagent"
            : `Detach ${count} local subagents`;
        },
        icon: "Unlink",
        isVisible: (ctx) =>
          (latest.current.localAgentSummaries.get(ctx.workspaceKey)?.attachedSubAgents.length ??
            0) > 0,
        async onSelect(ctx) {
          const subAgents =
            latest.current.localAgentSummaries.get(ctx.workspaceKey)?.attachedSubAgents ?? [];
          if (subAgents.length === 0) return;
          const count = await detachLocalSubAgents(latest.current.paseo, subAgents);
          latest.current.onNotify(
            count === 1 ? "Detached 1 local subagent" : `Detached ${count} local subagents`,
            "success",
          );
        },
      }),
    ];

    return () => {
      for (const dispose of disposers) dispose();
    };
  }, []);
}
