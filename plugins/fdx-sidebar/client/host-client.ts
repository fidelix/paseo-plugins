interface HostRuntimeStore {
  getClient(serverId: string): unknown;
}

/**
 * Paseo publishes its host runtime store on globalThis, so the plugin reaches the same host clients the app uses
 * for what the plugin API does not cover yet (read state, archive inspection).
 */
const STORE_KEY = "__paseoHostRuntimeStore";

function hostStore(): HostRuntimeStore | null {
  const store = (globalThis as Record<string, unknown>)[STORE_KEY] as Partial<HostRuntimeStore> | undefined;
  return typeof store?.getClient === "function" ? (store as HostRuntimeStore) : null;
}

export function hostClientsAvailable(): boolean {
  return hostStore() !== null;
}

/** The app's client for a host, or null when the store or the client is missing. Callers check the methods they use. */
export function hostClient(hostId: string): Record<string, unknown> | null {
  const client = hostStore()?.getClient(hostId);
  return typeof client === "object" && client !== null ? (client as Record<string, unknown>) : null;
}
