import type { PluginHostSummary, WorkspaceRef } from "@getpaseo/plugin/client";
import { getPaseoClient } from "@getpaseo/plugin/client";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from "react";

// Derived from the SDK so the plugin builds without @getpaseo/client installed.
type PaseoApi = ReturnType<typeof getPaseoClient>;
type PaseoWorkspace = Exclude<Parameters<PaseoApi["workspaces"]["ref"]>[0], string>;
type PaseoWorkspaceHandle = ReturnType<PaseoApi["workspaces"]["ref"]>;
type PaseoWorkspaceUpdate = Parameters<Parameters<PaseoWorkspaceHandle["subscribe"]>[0]>[0];
type PaseoProject = Awaited<ReturnType<PaseoApi["projects"]["list"]>>["projects"][number];
type PaseoProjectUpdate = Parameters<Parameters<PaseoApi["projects"]["subscribe"]>[0]>[0];

/** Full daemon descriptor: pull request, checks, services, forge. Not part of the plugin snapshot. */
export type WorkspaceDescriptor = PaseoWorkspace;
/** A descriptor together with the host it came from; descriptors themselves are host-agnostic. */
export interface DescriptorEntry {
  readonly hostId: string;
  readonly descriptor: WorkspaceDescriptor;
}

export function descriptorKey(hostId: string, workspaceId: string): string {
  return `${hostId}\u0000${workspaceId}`;
}

/** Live descriptors keyed by `descriptorKey(hostId, workspaceId)`. Each upsert replaces the entry object. */
class DescriptorStore {
  private readonly entries = new Map<string, DescriptorEntry>();
  private readonly hostKeys = new Map<string, Set<string>>();
  /** Per host, project id to Paseo's shared project key (`remote:github.com/org/repo`). */
  private readonly projectKeys = new Map<string, Map<string, string>>();
  private readonly listeners = new Set<() => void>();
  /** Bumped on every change, so readers of many entries can tell when to re-read. */
  version = 0;
  /** Host-qualified project ref key to shared project key; replaced only when the mapping changes. */
  identities: ReadonlyMap<string, string> = new Map();
  private identitySignature = "";

  get(key: string): WorkspaceDescriptor | null {
    return this.entries.get(key)?.descriptor ?? null;
  }

  knowsProject(hostId: string, projectId: string): boolean {
    return this.projectKeys.get(hostId)?.has(projectId) ?? false;
  }

  replaceProjects(hostId: string, projects: readonly PaseoProject[]): void {
    this.projectKeys.set(
      hostId,
      new Map(projects.map((project) => [project.projectId, project.projectKey ?? ""])),
    );
    this.emit();
  }

  applyProject(hostId: string, update: PaseoProjectUpdate): void {
    const keys = this.projectKeys.get(hostId) ?? new Map<string, string>();
    this.projectKeys.set(hostId, keys);
    if (update.kind === "upsert") keys.set(update.project.projectId, update.project.projectKey ?? "");
    else keys.delete(update.projectId);
    this.emit();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  replaceHost(hostId: string, workspaces: readonly WorkspaceDescriptor[]): void {
    this.dropKeys(hostId);
    const keys = new Set<string>();
    for (const workspace of workspaces) {
      const key = descriptorKey(hostId, workspace.id);
      keys.add(key);
      this.entries.set(key, { hostId, descriptor: workspace });
    }
    this.hostKeys.set(hostId, keys);
    this.emit();
  }

  apply(hostId: string, update: PaseoWorkspaceUpdate): void {
    const keys = this.hostKeys.get(hostId) ?? new Set<string>();
    this.hostKeys.set(hostId, keys);
    if (update.kind === "upsert") {
      const key = descriptorKey(hostId, update.workspace.id);
      keys.add(key);
      this.entries.set(key, { hostId, descriptor: update.workspace });
    } else {
      const key = descriptorKey(hostId, update.id);
      keys.delete(key);
      this.entries.delete(key);
    }
    this.emit();
  }

  removeHost(hostId: string): void {
    if (!this.hostKeys.has(hostId) && !this.projectKeys.has(hostId)) return;
    this.dropKeys(hostId);
    this.hostKeys.delete(hostId);
    this.projectKeys.delete(hostId);
    this.emit();
  }

  private dropKeys(hostId: string): void {
    for (const key of this.hostKeys.get(hostId) ?? []) this.entries.delete(key);
  }

  private emit(): void {
    this.version += 1;
    this.updateIdentities();
    for (const listener of this.listeners) listener();
  }

  /** As in Paseo, a shared key joins projects only while each host has a single project with it. */
  private updateIdentities(): void {
    const next = new Map<string, string>();
    for (const [hostId, keys] of this.projectKeys) {
      const counts = new Map<string, number>();
      for (const shared of keys.values()) if (shared) counts.set(shared, (counts.get(shared) ?? 0) + 1);
      for (const [projectId, shared] of keys) {
        if (shared && counts.get(shared) === 1) next.set(JSON.stringify([hostId, projectId]), shared);
      }
    }
    const signature = [...next].map(([key, shared]) => `${key}:${shared}`).sort().join("\n");
    if (signature === this.identitySignature) return;
    this.identitySignature = signature;
    this.identities = next;
  }
}

const RETRY_FIRST_MS = 2_000;
const RETRY_MAX_MS = 60_000;

/**
 * Subscribes to one online host's workspace directory and mirrors it into the store, retrying with backoff
 * when the subscription fails. Returns cleanup.
 */
function followHost(store: DescriptorStore, hostId: string): () => void {
  let disposed = false;
  let release: (() => void) | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let projectsLoading = false;
  const loadProjects = () => {
    if (projectsLoading) return;
    projectsLoading = true;
    getPaseoClient(hostId)
      .projects.list()
      .then((result) => {
        if (!disposed) store.replaceProjects(hostId, result.projects);
      })
      .catch((error) => console.error(`[better-sidebar] project list failed for host ${hostId}`, error))
      .finally(() => {
        projectsLoading = false;
      });
  };
  const loadUnknownProjects = (workspaces: readonly WorkspaceDescriptor[]) => {
    if (workspaces.some((workspace) => !store.knowsProject(hostId, workspace.projectId))) loadProjects();
  };
  const stopProjects = getPaseoClient(hostId).projects.subscribe((update) => {
    if (!disposed) store.applyProject(hostId, update);
  });
  loadProjects();
  const start = (delay: number) => {
    getPaseoClient(hostId)
      .workspaces.list({ subscribe: {}, filter: { includeBackground: true } })
      .then((result) => {
        const { subscription } = result;
        const unsubscribe = subscription.subscribe({
          snapshot: (snapshot) => {
            store.replaceHost(hostId, snapshot.entries);
            loadUnknownProjects(snapshot.entries);
          },
          update: (message) => {
            if (message.type !== "workspace_update") return;
            store.apply(hostId, message.payload);
            if (message.payload.kind === "upsert") loadUnknownProjects([message.payload.workspace]);
          },
        });
        release = () => {
          unsubscribe();
          void subscription.release().catch((error) => console.error("[better-sidebar] feed release failed", error));
        };
        if (disposed) release();
        else {
          store.replaceHost(hostId, result.entries);
          loadUnknownProjects(result.entries);
        }
      })
      .catch((error) => {
        console.error(`[better-sidebar] workspace feed failed for host ${hostId}`, error);
        if (!disposed) retry = setTimeout(() => start(Math.min(delay * 2, RETRY_MAX_MS)), delay);
      });
  };
  start(RETRY_FIRST_MS);
  return () => {
    disposed = true;
    if (retry) clearTimeout(retry);
    stopProjects();
    release?.();
    store.removeHost(hostId);
  };
}

const DescriptorContext = createContext<DescriptorStore | null>(null);

/**
 * Keeps one live descriptor subscription per online host while mounted. Hosts are followed and released
 * one by one, so a host connecting or dropping leaves the other hosts' pull request and check data alone.
 */
export function WorkspaceDescriptorFeed({
  hosts,
  children,
}: {
  hosts: readonly PluginHostSummary[];
  children: ReactNode;
}) {
  const store = useMemo(() => new DescriptorStore(), []);
  const followed = useRef(new Map<string, () => void>());
  const onlineIds = hosts
    .filter((host) => host.status === "online")
    .map((host) => host.serverId)
    .sort()
    .join("\n");
  useEffect(() => {
    const online = new Set(onlineIds ? onlineIds.split("\n") : []);
    for (const [hostId, cleanup] of followed.current) {
      if (online.has(hostId)) continue;
      cleanup();
      followed.current.delete(hostId);
    }
    for (const hostId of online) {
      if (!followed.current.has(hostId)) followed.current.set(hostId, followHost(store, hostId));
    }
  }, [store, onlineIds]);
  useEffect(() => {
    const current = followed.current;
    return () => {
      for (const cleanup of current.values()) cleanup();
      current.clear();
    };
  }, []);
  return <DescriptorContext.Provider value={store}>{children}</DescriptorContext.Provider>;
}

const NO_STORE_SUBSCRIBE = () => () => {};

/** The live descriptor for a workspace, or null until its host's feed delivers it. */
export function useWorkspaceDescriptor(reference: WorkspaceRef): WorkspaceDescriptor | null {
  const store = useContext(DescriptorContext);
  const key = descriptorKey(reference.hostId, reference.id);
  const read = useCallback(() => store?.get(key) ?? null, [store, key]);
  return useSyncExternalStore(store?.subscribe ?? NO_STORE_SUBSCRIBE, read, read);
}

const NO_VERSION = () => 0;
const NO_IDENTITIES: ReadonlyMap<string, string> = new Map();
const readNoIdentities = () => NO_IDENTITIES;

/**
 * Host-qualified project ref key (`JSON.stringify([hostId, projectId])`) to Paseo's shared project key,
 * from each host's project list. The map is replaced only when the mapping changes.
 */
export function useProjectIdentities(): ReadonlyMap<string, string> {
  const store = useContext(DescriptorContext);
  const read = useCallback(() => store?.identities ?? NO_IDENTITIES, [store]);
  return useSyncExternalStore(store?.subscribe ?? NO_STORE_SUBSCRIBE, store ? read : readNoIdentities, store ? read : readNoIdentities);
}

/** Reads any workspace's live descriptor by `descriptorKey`; the function changes identity whenever a descriptor changes. */
export function useDescriptorLookup(): (key: string) => WorkspaceDescriptor | null {
  const store = useContext(DescriptorContext);
  const version = useSyncExternalStore(
    store?.subscribe ?? NO_STORE_SUBSCRIBE,
    store ? () => store.version : NO_VERSION,
    store ? () => store.version : NO_VERSION,
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useCallback((key: string) => store?.get(key) ?? null, [store, version]);
}
