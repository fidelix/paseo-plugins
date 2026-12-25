import { archiveOne, inspectArchive, archiveScope, ArchiveWarning, checkArchive } from "./archive";
import type { AgentRef, PluginPaseoApi, WorkspaceRef } from "@getpaseo/plugin/client";
import { useEffect, useRef } from "react";
import { planArchiveWithDescendants } from "../shared/forest-engine";
import { buildDetachParentPatch, buildParentWorkspacePatch, buildResetParentPatch } from "../shared/metadata-keys";
import { getFdxSidebarApi } from "./extension-api";
import type { LocalAgentSummary } from "./agent-tree";
import type { SidebarForestNode } from "./use-project-forest";

/** Explicitly parents `child` under `parentWorkspaceId` in Paseo `workspace.metadata`. */
export async function setWorkspaceParentMetadata(
  paseo: PluginPaseoApi,
  child: WorkspaceRef,
  parent: WorkspaceRef,
): Promise<void> {
  await paseo.workspaces
    .ref(child)
    .setMetadata(buildParentWorkspacePatch(parent.id, child.hostId === parent.hostId ? null : parent.hostId));
}

/** Explicitly detaches `workspace` to root (`fdx.detached: true`) in Paseo `workspace.metadata`. */
export async function detachWorkspaceToRoot(paseo: PluginPaseoApi, workspace: WorkspaceRef): Promise<void> {
  await paseo.workspaces.ref(workspace).setMetadata(buildDetachParentPatch());
}

/** Clears explicit parenting overrides so Paseo's native `parentWorkspace` takes over again. */
export async function resetWorkspaceParentMetadata(paseo: PluginPaseoApi, workspace: WorkspaceRef): Promise<void> {
  await paseo.workspaces.ref(workspace).setMetadata(buildResetParentPatch());
}

/** Detaches every attached local subagent inside a workspace via `paseo.agents.ref(agent).detach()`. */
export async function detachLocalSubAgents(paseo: PluginPaseoApi, subAgents: readonly AgentRef[]): Promise<number> {
  let detached = 0;
  for (const agent of subAgents) {
    await paseo.agents.ref(agent).detach();
    detached += 1;
  }
  return detached;
}

// The daemon owns local agent lifecycle. Never detach an agent on a rejected archive.
export async function archiveWorkspacePromoteChildren(
  paseo: PluginPaseoApi,
  node: SidebarForestNode,
  retry?: ArchiveWarning,
): Promise<void> {
  await archiveOne(paseo, node.workspace.reference, retry);
  await promoteChildren(paseo, node, null);
}

async function promoteChildren(
  paseo: PluginPaseoApi,
  node: SidebarForestNode,
  survivors: ReadonlyMap<string, WorkspaceRef | null> | null,
) {
  const failures: string[] = [];
  for (const child of node.children) {
    if (survivors && !survivors.has(child.workspace.key)) continue;
    try {
      const parent = survivors?.get(child.workspace.key);
      if (parent) await setWorkspaceParentMetadata(paseo, child.workspace.reference, parent);
      else await detachWorkspaceToRoot(paseo, child.workspace.reference);
    } catch (error) {
      failures.push(child.workspace.title + ": " + String(error));
    }
  }
  if (failures.length) throw new Error("Archived, but could not promote " + failures.join(", "));
}

/** Returns true when a workspace or any of its live local agents is currently running/initializing. */
export function isWorkspaceNodeRunning(
  node: SidebarForestNode,
  localAgentSummaries: ReadonlyMap<string, LocalAgentSummary>,
): boolean {
  return node.workspace.urgency === "running" || localAgentSummaries.get(node.workspace.key)?.hasRunningAgent === true;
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
  retry?: ArchiveWarning,
): Promise<ArchiveWithDescendantsResult> {
  const plan = planArchiveWithDescendants(node, (candidate) => isWorkspaceNodeRunning(candidate, localAgentSummaries));

  const refs = plan.toArchive.map((target) => target.workspace.reference);
  const scope = "tree:" + node.workspace.key + ":" + archiveScope(refs);
  const blocked = await inspectArchive(refs);
  const confirmed = checkArchive(
    scope,
    plan.toArchive.map((target) => target.workspace),
    blocked,
    retry,
  );
  const survivors = new Map(
    plan.promotions.map(({ child, newParent }) => [child.workspace.key, newParent?.workspace.reference ?? null]),
  );
  let archived = 0;
  for (const target of plan.toArchive) {
    try {
      await archiveOne(paseo, target.workspace.reference, retry, scope, confirmed);
      archived++;
      // Commit each promotion only after its immediate parent was archived.
      // A later failure must leave the surviving branch attached to a live ancestor.
      await promoteChildren(paseo, target, survivors);
    } catch (error) {
      if (error instanceof ArchiveWarning) {
        throw new ArchiveWarning(
          archived + "/" + plan.toArchive.length + " archived. " + target.workspace.title + ": " + error.message,
          scope,
          error.warnings,
        );
      }
      throw new Error(
        archived + "/" + plan.toArchive.length + " archived. " + target.workspace.title + ": " + String(error),
      );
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
          const count = latest.current.localAgentSummaries.get(ctx.workspaceKey)?.attachedSubAgents.length ?? 0;
          return count === 1 ? "Detach 1 local subagent" : `Detach ${count} local subagents`;
        },
        icon: "Unlink",
        isVisible: (ctx) =>
          (latest.current.localAgentSummaries.get(ctx.workspaceKey)?.attachedSubAgents.length ?? 0) > 0,
        async onSelect(ctx) {
          const subAgents = latest.current.localAgentSummaries.get(ctx.workspaceKey)?.attachedSubAgents ?? [];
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
