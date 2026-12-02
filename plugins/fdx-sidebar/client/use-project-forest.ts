import type { PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import { type WorkspaceRef, useWorkspaces } from "@getpaseo/plugin/client";
import { useMemo } from "react";
import {
  type ForestNode,
  type ForestUrgency,
  type ForestWorkspaceInput,
  type MaxHierarchyDepth,
  type ProjectForest,
} from "../shared/forest";
import { buildProjectForest } from "../shared/forest-engine";
import { readFdxMetadata } from "../shared/metadata-keys";
import type { WorkspaceExtensionContext } from "../shared/extension-api";
import { EMPTY_LOCAL_AGENT_SUMMARY, useLocalAgentSummaries } from "./agent-tree";
import { descriptorKey, useDescriptorLookup } from "./workspace-descriptors";

const FIVE_DAYS_MS = 5 * 24 * 60 * 60 * 1000;

export interface SidebarWorkspaceInput extends ForestWorkspaceInput {
  readonly reference: WorkspaceRef;
  readonly branch: string | null;
}

export type SidebarForestNode = ForestNode<SidebarWorkspaceInput>;
export type SidebarProjectForest = ProjectForest<SidebarWorkspaceInput>;

function indicatorToUrgency(indicator: WorkspaceIndicator | undefined): ForestUrgency {
  if (!indicator || indicator === "done") return "idle";
  return indicator;
}

function isIndicatorPending(indicator: WorkspaceIndicator | undefined): boolean {
  return (
    indicator === "needs_input" ||
    indicator === "failed" ||
    indicator === "running" ||
    indicator === "attention"
  );
}

function isOlderThan(iso: string | null | undefined, thresholdMs: number, now: number): boolean {
  if (!iso) return false;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) && now - parsed > thresholdMs;
}

const byNativeParent = (workspace: PluginWorkspaceSnapshot) =>
  workspace.parentWorkspace?.id ?? [];
const byPinned = (workspace: PluginWorkspaceSnapshot) =>
  workspace.pinnedAt !== null ? "pinned" : [];

/**
 * Builds an Orca forest for every project (or a single active project) from live workspace
 * snapshots, live descriptors (`workspace.metadata`), and strictly local agent summaries.
 *
 * Notice `PluginWorkspaceSnapshot` does not include `.metadata` in `@getpaseo/plugin@0.18.0`,
 * so live `fdx.*` metadata is read from `useDescriptorLookup()`.
 */
export function useSidebarForest({
  allWorkspaceGroups,
  pinnedRefs,
  where,
  indicators,
  identityOfKey,
  maxDepth,
  nestEnabled,
  expandedChildrenKeys,
  now,
}: {
  /** All visible non-pinned (or combined) project groups with their ordered `WorkspaceRef` items. */
  readonly allWorkspaceGroups: readonly {
    readonly key: string;
    readonly title?: string | null;
    readonly items: readonly WorkspaceRef[];
  }[];
  /** Ordered pinned workspace refs (from `pinned` / `pinnedOrder`). */
  readonly pinnedRefs: readonly WorkspaceRef[];
  /** Filter predicate matching visible workspaces. */
  readonly where?: (workspace: PluginWorkspaceSnapshot) => boolean;
  /** Live urgency indicator map from `useWorkspaceIndicators`. */
  readonly indicators: ReadonlyMap<string, WorkspaceIndicator>;
  /** Resolves host-qualified project ref key to shared project key. */
  readonly identityOfKey: (key: string) => string;
  readonly maxDepth: MaxHierarchyDepth;
  /** When false, disables automatic native parenting (explicit `fdx.parentWorkspaceId` still applies). */
  readonly nestEnabled: boolean;
  /** Set of parent workspace keys whose children are currently expanded. */
  readonly expandedChildrenKeys: ReadonlySet<string>;
  readonly now: number;
}): {
  /** Unified forest across all visible projects (used for Pinned, cross-project lookups, and ancestor lookup). */
  readonly globalForest: SidebarProjectForest;
  /** Per-project forest keyed by shared project identity (with `adoptedFrom` and cross-project badges). */
  readonly forestByProject: ReadonlyMap<string, SidebarProjectForest>;
  /** All `SidebarWorkspaceInput` records indexed by workspace ref key. */
  readonly inputByKey: ReadonlyMap<string, SidebarWorkspaceInput>;
} {
  const descriptorOf = useDescriptorLookup();
  const localAgents = useLocalAgentSummaries();

  // Lightweight fallback indexes from snapshots (available on frame 1 before descriptors finish streaming).
  const nativeParentGroups = useWorkspaces({ where, groupBy: byNativeParent });
  const pinnedGroups = useWorkspaces({ where, groupBy: byPinned });

  const nativeParentByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of nativeParentGroups) {
      const parentId = String(group.key);
      for (const ref of group.items) map.set(ref.key, parentId);
    }
    return map;
  }, [nativeParentGroups]);

  const pinnedSet = useMemo(() => {
    const set = new Set<string>(pinnedRefs.map((ref) => ref.key));
    for (const group of pinnedGroups) {
      for (const ref of group.items) set.add(ref.key);
    }
    return set;
  }, [pinnedRefs, pinnedGroups]);

  return useMemo(() => {
    const inputs: SidebarWorkspaceInput[] = [];
    const inputByKey = new Map<string, SidebarWorkspaceInput>();
    const projectKeys = new Set<string>();

    const addWorkspace = (
      reference: WorkspaceRef,
      fallbackProjectKey: string | null,
      fallbackProjectName: string | null,
    ) => {
      if (inputByKey.has(reference.key)) return;
      const descriptor = descriptorOf(descriptorKey(reference.hostId, reference.id));
      const hostProjectRefKey = descriptor
        ? JSON.stringify([reference.hostId, descriptor.projectId])
        : null;
      const projectKey =
        fallbackProjectKey ??
        (hostProjectRefKey ? identityOfKey(hostProjectRefKey) : "unknown");
      const projectName =
        descriptor?.projectCustomName?.trim() ||
        descriptor?.projectDisplayName ||
        fallbackProjectName ||
        projectKey;

      const indicator =
        indicators.get(reference.key) ??
        (descriptor?.status as WorkspaceIndicator | undefined);
      const local = localAgents.get(reference.key) ?? EMPTY_LOCAL_AGENT_SUMMARY;
      const lastActivity =
        descriptor?.lastUserMessageAt ?? descriptor?.activityAt ?? descriptor?.createdAt ?? null;
      const isPending = isIndicatorPending(indicator) || local.urgent !== "idle";
      const isStale = !isPending && isOlderThan(lastActivity, FIVE_DAYS_MS, now);

      const nativeParentId = nestEnabled
        ? (descriptor?.parentWorkspaceId ?? nativeParentByKey.get(reference.key) ?? null)
        : null;

      const entry: SidebarWorkspaceInput = {
        reference,
        key: reference.key,
        id: reference.id,
        hostId: reference.hostId,
        title: descriptor?.title?.trim() || descriptor?.name || reference.id,
        branch: descriptor?.gitRuntime?.currentBranch ?? null,
        projectKey,
        projectName,
        pinned: pinnedSet.has(reference.key) || descriptor?.pinnedAt != null,
        nativeParentWorkspaceId: nativeParentId,
        metadata: descriptor?.metadata,
        urgency: indicatorToUrgency(indicator),
        isStale,
        isPending,
        localAgentCount: local.count,
        localAgentUrgent: local.urgent,
      };
      inputs.push(entry);
      inputByKey.set(reference.key, entry);
      projectKeys.add(projectKey);
    };

    // Preserve display order: pinned first (in pinned order), then project groups in order.
    for (const ref of pinnedRefs) addWorkspace(ref, null, null);
    for (const group of allWorkspaceGroups) {
      const projectKey = String(group.key);
      projectKeys.add(projectKey);
      for (const ref of group.items) addWorkspace(ref, projectKey, group.title ?? null);
    }

    const globalForest = buildProjectForest({
      activeProjectKey: null,
      allWorkspaces: inputs,
      maxDepth,
      expandedChildrenKeys,
    });

    const forestByProject = new Map<string, SidebarProjectForest>();
    for (const projectKey of projectKeys) {
      forestByProject.set(
        projectKey,
        buildProjectForest({
          activeProjectKey: projectKey,
          allWorkspaces: inputs,
          maxDepth,
          expandedChildrenKeys,
        }),
      );
    }

    return { globalForest, forestByProject, inputByKey };
  }, [
    allWorkspaceGroups,
    pinnedRefs,
    descriptorOf,
    localAgents,
    indicators,
    identityOfKey,
    nativeParentByKey,
    pinnedSet,
    maxDepth,
    nestEnabled,
    expandedChildrenKeys,
    now,
  ]);
}

/** Builds a `WorkspaceExtensionContext` for Extension API v1 hooks and registered actions. */
export function buildExtensionContext(
  node: SidebarForestNode,
): WorkspaceExtensionContext {
  const ws = node.workspace;
  return {
    workspaceKey: ws.key,
    workspaceId: ws.id,
    hostId: ws.hostId,
    projectKey: ws.projectKey,
    projectName: ws.projectName,
    title: ws.title,
    branch: ws.branch,
    pinned: ws.pinned,
    metadata: ws.metadata ?? {},
    fdx: readFdxMetadata(ws.metadata),
    depth: node.depth,
    parentWorkspaceKey: node.parentKey,
    descendantCount: node.descendantCount,
    localAgentCount: node.localAgentCount,
  };
}
