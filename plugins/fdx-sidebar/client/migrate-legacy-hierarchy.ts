import { type WorkspaceRef, usePaseo, useSettings, useWorkspaces } from "@getpaseo/plugin/client";
import { useEffect, useRef } from "react";
import { legacyMigrationSettings } from "../shared/legacy-migration";
import {
  buildDetachParentPatch,
  buildParentWorkspacePatch,
  readFdxMetadata,
} from "../shared/metadata-keys";
import { useHierarchy } from "./hierarchy";
import { descriptorKey, useDescriptorLookup } from "./workspace-descriptors";

function parseWorkspaceRefKey(key: string): { hostId: string; workspaceId: string } | null {
  try {
    const parsed: unknown = JSON.parse(key);
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "string"
    ) {
      return { hostId: parsed[0], workspaceId: parsed[1] };
    }
  } catch {
    // Ignore malformed keys.
  }
  return null;
}

/**
 * One-time, non-blocking migration of legacy `hierarchy.json` parent/detach overrides into
 * Paseo `workspace.metadata` (`fdx.parentWorkspaceId` / `fdx.detached`).
 *
 * - Never overwrites a workspace that already has `fdx.parentWorkspaceId` or `fdx.detached`.
 * - Records each handled key in device-scoped `legacy-migration` settings so future edits
 *   are never clobbered by old `hierarchy.json` entries.
 * - Cross-host legacy parent entries are left untouched (workspace metadata is host-local).
 */
export function useMigrateLegacyHierarchyToMetadata(workspaces: readonly WorkspaceRef[]): void {
  const paseo = usePaseo();
  const { parents } = useHierarchy();
  const descriptorOf = useDescriptorLookup();
  const migrationState = useSettings(legacyMigrationSettings);
  const inFlight = useRef(new Set<string>());

  useEffect(() => {
    if (migrationState.status !== "ready") return;
    const entries = Object.entries(parents);
    if (entries.length === 0) return;

    const alreadyMigrated = new Set(migrationState.values.migratedHierarchyKeys);
    const workspaceByKey = new Map(workspaces.map((ws) => [ws.key, ws]));

    const pending: Array<{
      workspace: WorkspaceRef;
      patch: ReturnType<typeof buildDetachParentPatch> | null;
    }> = [];

    for (const [workspaceKey, parentKey] of entries) {
      if (alreadyMigrated.has(workspaceKey) || inFlight.current.has(workspaceKey)) continue;
      const workspace = workspaceByKey.get(workspaceKey);
      if (!workspace) continue;
      const descriptor = descriptorOf(descriptorKey(workspace.hostId, workspace.id));
      if (!descriptor) continue;

      const fdx = readFdxMetadata(descriptor.metadata);
      if (fdx.parentWorkspaceId !== null || fdx.detached) {
        pending.push({ workspace, patch: null });
        continue;
      }

      if (parentKey === null) {
        pending.push({ workspace, patch: buildDetachParentPatch() });
        continue;
      }

      const parsedParent = parseWorkspaceRefKey(parentKey);
      if (!parsedParent || parsedParent.hostId !== workspace.hostId) {
        // Cross-host or malformed parent cannot be stored in host-local workspace metadata.
        pending.push({ workspace, patch: null });
        continue;
      }

      pending.push({
        workspace,
        patch: buildParentWorkspacePatch(parsedParent.workspaceId),
      });
    }

    if (pending.length === 0) return;

    for (const item of pending) inFlight.current.add(item.workspace.key);

    let cancelled = false;
    void (async () => {
      const completedKeys: string[] = [];
      for (const item of pending) {
        if (cancelled) break;
        const key = item.workspace.key;
        if (!item.patch) {
          completedKeys.push(key);
          continue;
        }
        try {
          await paseo.workspaces.ref(item.workspace).setMetadata(item.patch);
          completedKeys.push(key);
        } catch (error) {
          console.error(
            `[fdx-sidebar] failed to migrate legacy hierarchy for ${item.workspace.id}`,
            error,
          );
        } finally {
          inFlight.current.delete(key);
        }
      }

      for (const item of pending) inFlight.current.delete(item.workspace.key);

      if (cancelled || completedKeys.length === 0) return;
      const merged = Array.from(
        new Set([...migrationState.values.migratedHierarchyKeys, ...completedKeys]),
      );
      try {
        await migrationState.save({ migratedHierarchyKeys: merged }, migrationState.revision);
      } catch (error) {
        console.error("[fdx-sidebar] failed to record legacy hierarchy migration progress", error);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [paseo, parents, workspaces, descriptorOf, migrationState]);
}

/** Zero-UI component mounted inside `WorkspaceDescriptorFeed` to run the one-time hierarchy migration. */
export function LegacyHierarchyMigrator(): null {
  const workspaces = useWorkspaces();
  useMigrateLegacyHierarchyToMetadata(workspaces);
  return null;
}
