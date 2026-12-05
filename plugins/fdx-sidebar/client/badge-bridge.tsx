import type { PluginTheme } from "@getpaseo/plugin";
import { type WorkspaceRef, useHosts } from "@getpaseo/plugin/client";
import { Component, type ComponentType, type ReactNode, type RefObject, useEffect, useMemo, useSyncExternalStore } from "react";
import type { View } from "react-native";
import { IS_WEB, reactFiberOf } from "./web";

/**
 * Other plugins' workspace row badges for apps without `WorkspaceRowBadges` (Paseo PR #11089), web only.
 *
 * Paseo draws a badge by mounting the plugin's item under `PluginInstallationProvider`, which builds every
 * provider a plugin's hooks read from the installation alone. This view already runs under that provider
 * (for its own installation), and under `SidebarViewSlot`, which reads the installed plugins from the
 * registry with `useSyncExternalStore`. Both are found by walking up the React tree from the view; the
 * registry's `getSnapshot` sits on that hook's queue. Nothing is drawn when either is missing.
 */

interface BadgeItem {
  readonly id: string;
  readonly Component: ComponentType<Record<string, unknown>>;
}

interface Installation {
  readonly id: string;
  readonly serverId: string;
  readonly workspaceRowBadgeItems: readonly BadgeItem[];
}

interface Bridge {
  readonly Provider: ComponentType<{ plugin: Installation; children: ReactNode }>;
  readonly getPlugins: () => readonly Installation[];
  readonly selfId: string;
}

interface Fiber {
  readonly return: Fiber | null;
  readonly type: unknown;
  readonly memoizedProps: unknown;
  readonly memoizedState: unknown;
}

interface Hook {
  readonly next: Hook | null;
  readonly queue: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const isInstallation = (value: unknown): value is Installation =>
  isObject(value) &&
  typeof value.id === "string" &&
  typeof value.serverId === "string" &&
  Array.isArray(value.workspaceRowBadgeItems);

function registryReader(fiber: Fiber): (() => readonly Installation[]) | null {
  let hook = fiber.memoizedState;
  for (let count = 0; isObject(hook) && "next" in hook && count < 200; count += 1) {
    const queue = (hook as unknown as Hook).queue;
    if (
      isObject(queue) &&
      typeof queue.getSnapshot === "function" &&
      Array.isArray(queue.value) &&
      queue.value.some(isInstallation)
    ) {
      return queue.getSnapshot as () => readonly Installation[];
    }
    hook = (hook as unknown as Hook).next;
  }
  return null;
}

function discover(node: unknown): Bridge | null {
  let fiber = reactFiberOf(node) as Fiber | null;
  let Provider: Bridge["Provider"] | null = null;
  let selfId: string | null = null;
  let getPlugins: Bridge["getPlugins"] | null = null;
  for (let hops = 0; fiber && hops < 500 && !(Provider && getPlugins); hops += 1) {
    const props = fiber.memoizedProps;
    if (!Provider && typeof fiber.type === "function" && isObject(props) && isInstallation(props.plugin)) {
      Provider = fiber.type as Bridge["Provider"];
      selfId = props.plugin.id;
    }
    if (!getPlugins) getPlugins = registryReader(fiber);
    fiber = fiber.return;
  }
  return Provider && getPlugins && selfId ? { Provider, getPlugins, selfId } : null;
}

const POLL_MS = 2000;
const NONE: readonly Installation[] = [];
let bridge: Bridge | null = null;
let plugins: readonly Installation[] = NONE;
const listeners = new Set<() => void>();
let poll: ReturnType<typeof setInterval> | null = null;

function refresh(): void {
  if (!bridge) return;
  let next: readonly Installation[];
  try {
    next = bridge.getPlugins();
  } catch {
    return;
  }
  if (next === plugins) return;
  plugins = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  poll ??= setInterval(refresh, POLL_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && poll) {
      clearInterval(poll);
      poll = null;
    }
  };
}

const readPlugins = () => plugins;

/** Finds the bridge from a view inside the sidebar view, once. */
export function useBadgeBridge(ref: RefObject<View | null>, enabled: boolean): void {
  useEffect(() => {
    if (!IS_WEB || !enabled || bridge) return;
    try {
      bridge = discover(ref.current);
    } catch {
      bridge = null;
    }
    refresh();
  }, [ref, enabled]);
}

interface Target {
  readonly key: string;
  readonly plugin: Installation;
  readonly item: BadgeItem;
}

function targetsOf(installed: readonly Installation[], hostId: string | null): Target[] {
  if (!bridge) return [];
  const selfId = bridge.selfId;
  return installed
    .filter((plugin) => plugin.id !== selfId && (hostId === null || plugin.serverId === hostId))
    .flatMap((plugin) => plugin.workspaceRowBadgeItems.map((item) => ({ key: `${plugin.id}/${item.id}`, plugin, item })));
}

/** Whether any other installed plugin adds row badges. */
export function useHasBridgedRowBadges(): boolean {
  const installed = useSyncExternalStore(subscribe, readPlugins, readPlugins);
  return useMemo(() => targetsOf(installed, null).length > 0, [installed]);
}

class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

const LAYOUT = { compact: false, platform: "web" } as const;

/** The badges of plugins installed on the workspace's host, bare, as Paseo's rows draw them. */
export function BridgedRowBadges({ workspace, theme }: { workspace: WorkspaceRef; theme: PluginTheme }) {
  const installed = useSyncExternalStore(subscribe, readPlugins, readPlugins);
  const hosts = useHosts();
  const label = hosts.find((host) => host.serverId === workspace.hostId)?.label ?? workspace.hostId;
  const targets = useMemo(() => targetsOf(installed, workspace.hostId), [installed, workspace.hostId]);
  const props = useMemo(
    () => ({ theme, host: { id: workspace.hostId, label }, layout: LAYOUT, workspaceId: workspace.id }),
    [theme, workspace.hostId, workspace.id, label],
  );
  const Provider = bridge?.Provider;
  if (!Provider) return null;
  return targets.map(({ key, plugin, item }) => (
    <Boundary key={key}>
      <Provider plugin={plugin}>
        <item.Component {...props} />
      </Provider>
    </Boundary>
  ));
}
