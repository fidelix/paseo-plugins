import type { PluginWorkspaceSnapshot } from "@getpaseo/plugin";

type Indicator = PluginWorkspaceSnapshot["indicator"];

interface ReadStateClient {
  clearWorkspaceAttention(workspaceId: string | string[]): Promise<void>;
  markWorkspaceUnread(workspaceId: string): Promise<void>;
}

interface HostRuntimeStore {
  getClient(serverId: string): unknown;
}

/**
 * Paseo keeps read state on its own host clients; the plugin API has no read/unread call yet. The app
 * publishes its host runtime store on globalThis, so the plugin reaches the same client the sidebar uses.
 */
const STORE_KEY = "__paseoHostRuntimeStore";

function hostStore(): HostRuntimeStore | null {
  const store = (globalThis as Record<string, unknown>)[STORE_KEY] as Partial<HostRuntimeStore> | undefined;
  return typeof store?.getClient === "function" ? (store as HostRuntimeStore) : null;
}

function hostClient(hostId: string): ReadStateClient {
  const client = hostStore()?.getClient(hostId) as Partial<ReadStateClient> | null | undefined;
  if (typeof client?.clearWorkspaceAttention !== "function" || typeof client.markWorkspaceUnread !== "function") {
    throw new Error("Paseo did not expose this host's client");
  }
  return client as ReadStateClient;
}

export function readStateAvailable(): boolean {
  return hostStore() !== null;
}

/** Unread, as Paseo counts it: finished or failed and not yet looked at. */
export const canMarkRead = (indicator: Indicator) => indicator === "attention" || indicator === "failed";

/** Paseo marks the newest finished root agent unread, so only a settled, read workspace qualifies. */
export const canMarkUnread = (indicator: Indicator) => indicator === "done";

interface Target {
  readonly hostId: string;
  readonly id: string;
}

export async function markRead(targets: readonly Target[]): Promise<void> {
  const byHost = new Map<string, string[]>();
  for (const target of targets) byHost.set(target.hostId, [...(byHost.get(target.hostId) ?? []), target.id]);
  await Promise.all([...byHost].map(([hostId, ids]) => hostClient(hostId).clearWorkspaceAttention(ids)));
}

/** Resolves with the targets that failed. */
export async function markUnread(targets: readonly Target[]): Promise<{ target: Target; error: unknown }[]> {
  const results = await Promise.allSettled(targets.map((target) => hostClient(target.hostId).markWorkspaceUnread(target.id)));
  return results.flatMap((result, index) => (result.status === "rejected" ? [{ target: targets[index]!, error: result.reason }] : []));
}
