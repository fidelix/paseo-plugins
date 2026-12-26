import type { WorkspaceDescriptor } from "./workspace-descriptors";

// Keep in sync with the fields read by useSidebarForest. Git diff stats, PR checks
// and service changes can update the subscribed row without rebuilding every tree.
export function forestChanged(a: WorkspaceDescriptor, b: WorkspaceDescriptor) {
  return (
    a.title !== b.title ||
    a.name !== b.name ||
    a.projectCustomName !== b.projectCustomName ||
    a.projectDisplayName !== b.projectDisplayName ||
    a.gitRuntime?.currentBranch !== b.gitRuntime?.currentBranch ||
    a.status !== b.status ||
    a.pinnedAt !== b.pinnedAt ||
    a.parentWorkspaceId !== b.parentWorkspaceId ||
    (a.lastUserMessageAt ?? a.activityAt ?? a.createdAt) !== (b.lastUserMessageAt ?? b.activityAt ?? b.createdAt) ||
    (a.metadata !== b.metadata && JSON.stringify(a.metadata) !== JSON.stringify(b.metadata))
  );
}
