import type { FdxMetadata } from "./metadata-keys";

/**
 * Frozen FDX Sidebar Extension API v1.
 *
 * External plugins (such as `fdx-lifecycle` or future Mastra workflow integrations) obtain the
 * singleton registry via `getFdxSidebarApi()` — or directly via
 * `globalThis[Symbol.for("fdx.sidebar.api.v1")]` — regardless of plugin load order.
 *
 * `registerWorkspaceMeta` and `registerHoverCardSection` are strictly declarative data contracts
 * so Web/Desktop DOM hover cards, Mobile long-press sheets, and React Native workspace rows
 * render extensions identically without cross-runtime DOM/RN mismatches.
 */

export const FDX_SIDEBAR_API_VERSION = 1 as const;
export const FDX_SIDEBAR_API_SYMBOL = Symbol.for("fdx.sidebar.api.v1");

export type ExtensionTone = "neutral" | "muted" | "accent" | "success" | "warning" | "danger";

export interface WorkspaceExtensionContext {
  readonly workspaceKey: string;
  readonly workspaceId: string;
  readonly hostId: string;
  readonly projectKey: string;
  readonly projectName: string;
  readonly title: string;
  readonly branch: string | null;
  readonly pinned: boolean;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly fdx: FdxMetadata;
  readonly depth: number;
  readonly parentWorkspaceKey: string | null;
  readonly descendantCount: number;
  readonly localAgentCount: number;
}

/** Compact declarative pill/badge rendered on workspace row line 2. */
export interface WorkspaceMetaItem {
  readonly id: string;
  readonly label: string;
  readonly tone?: ExtensionTone;
  /** Optional Lucide icon name (e.g. "check-circle", "sparkles", "git-branch"). */
  readonly icon?: string;
  readonly tooltip?: string;
  readonly onPress?: () => void;
}

export interface WorkspaceMetaProvider {
  readonly id: string;
  /** Lower values render earlier on line 2 (default `100`). */
  readonly order?: number;
  getItems(ctx: WorkspaceExtensionContext): readonly WorkspaceMetaItem[] | null | undefined;
}

/** Declarative block inside a Hover Card v2 / Mobile sheet extension section. */
export type HoverCardBlock =
  | {
      readonly kind: "keyValue";
      readonly label: string;
      readonly value: string;
      readonly tone?: ExtensionTone;
      readonly monospace?: boolean;
      readonly copyValue?: string;
    }
  | {
      readonly kind: "text";
      readonly text: string;
      readonly tone?: ExtensionTone;
    }
  | {
      readonly kind: "badgeList";
      readonly items: readonly {
        readonly label: string;
        readonly tone?: ExtensionTone;
        readonly url?: string;
      }[];
    }
  | {
      readonly kind: "callout";
      readonly title?: string;
      readonly body: string;
      readonly tone?: ExtensionTone;
    }
  | {
      readonly kind: "actions";
      readonly actions: readonly {
        readonly id: string;
        readonly label: string;
        readonly tone?: ExtensionTone;
        readonly onPress: () => void | Promise<void>;
      }[];
    };

export interface HoverCardSection {
  readonly id: string;
  readonly title?: string;
  readonly blocks: readonly HoverCardBlock[];
}

export interface HoverCardSectionProvider {
  readonly id: string;
  /** Lower values render closer to the top of the hover card (default `100`). */
  readonly order?: number;
  getSection(ctx: WorkspaceExtensionContext): HoverCardSection | null | undefined;
}

export type WorkspaceActionGroup = "primary" | "organize" | "hierarchy" | "extension" | "danger";

/** Action registered into the workspace `⋯` menu (Hover Card v2 on desktop/web, long-press sheet on mobile). */
export interface WorkspaceActionDefinition {
  readonly id: string;
  readonly group?: WorkspaceActionGroup;
  /** Lower values render earlier inside their group (default `100`). */
  readonly order?: number;
  /** Return `false` to hide this action for the given workspace. */
  isVisible?: (ctx: WorkspaceExtensionContext) => boolean;
  readonly label: string | ((ctx: WorkspaceExtensionContext) => string);
  readonly icon?: string;
  readonly tone?: ExtensionTone;
  readonly destructive?: boolean;
  onSelect(ctx: WorkspaceExtensionContext): void | Promise<void>;
}

export interface WorkspaceDrawerBadge {
  readonly count: number;
  readonly label?: string;
  readonly tone?: ExtensionTone;
}

export interface WorkspaceDrawerRenderProps {
  readonly ctx: WorkspaceExtensionContext;
  readonly expanded: boolean;
  readonly toggle: () => void;
}

/**
 * Expandable drawer slot below a workspace row (for example, local agents or future Mastra
 * task lists). Typed generically as `TNode = unknown` in `shared/` to stay React-free;
 * `client/extension-api.ts` narrows `TNode` to `ReactNode`.
 */
export interface WorkspaceDrawerDefinition<TNode = unknown> {
  readonly id: string;
  readonly order?: number;
  /** Return `null`/`undefined` when this workspace has nothing to show in this drawer. */
  getBadge(ctx: WorkspaceExtensionContext): WorkspaceDrawerBadge | null | undefined;
  /** Return `true` when the chevron/badge should remain visible without row hover. */
  isPersistent?: (ctx: WorkspaceExtensionContext) => boolean;
  renderContent(props: WorkspaceDrawerRenderProps): TNode;
}

export interface FdxSidebarExtensionsSnapshot {
  readonly version: number;
  readonly metaProviders: readonly WorkspaceMetaProvider[];
  readonly hoverCardSections: readonly HoverCardSectionProvider[];
  readonly workspaceActions: readonly WorkspaceActionDefinition[];
  readonly workspaceDrawers: readonly WorkspaceDrawerDefinition[];
}

export interface FdxSidebarApiV1 {
  readonly apiVersion: typeof FDX_SIDEBAR_API_VERSION;
  registerWorkspaceMeta(provider: WorkspaceMetaProvider): () => void;
  registerHoverCardSection(provider: HoverCardSectionProvider): () => void;
  registerWorkspaceAction(action: WorkspaceActionDefinition): () => void;
  registerWorkspaceDrawer<TNode = unknown>(drawer: WorkspaceDrawerDefinition<TNode>): () => void;
  /**
   * Notifies the sidebar that external reactive data read by registered providers has changed
   * (for example, an async wrap-up or workflow update) without re-registering providers.
   */
  notifyChange(): void;
  getSnapshot(): FdxSidebarExtensionsSnapshot;
  subscribe(listener: () => void): () => void;
}

const DEFAULT_ORDER = 100;

function sortByOrder<T extends { readonly id: string; readonly order?: number }>(
  entries: Iterable<T>,
): readonly T[] {
  return [...entries].sort((a, b) => {
    const orderDiff = (a.order ?? DEFAULT_ORDER) - (b.order ?? DEFAULT_ORDER);
    return orderDiff !== 0 ? orderDiff : a.id.localeCompare(b.id);
  });
}

function createFdxSidebarApi(): FdxSidebarApiV1 {
  const metaProviders = new Map<string, WorkspaceMetaProvider>();
  const hoverCardSections = new Map<string, HoverCardSectionProvider>();
  const workspaceActions = new Map<string, WorkspaceActionDefinition>();
  const workspaceDrawers = new Map<string, WorkspaceDrawerDefinition>();
  const listeners = new Set<() => void>();

  let version = 0;
  let snapshot: FdxSidebarExtensionsSnapshot = {
    version,
    metaProviders: [],
    hoverCardSections: [],
    workspaceActions: [],
    workspaceDrawers: [],
  };

  function emit(): void {
    version += 1;
    snapshot = {
      version,
      metaProviders: sortByOrder(metaProviders.values()),
      hoverCardSections: sortByOrder(hoverCardSections.values()),
      workspaceActions: sortByOrder(workspaceActions.values()),
      workspaceDrawers: sortByOrder(workspaceDrawers.values()),
    };
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        console.error("[fdx-sidebar] extension listener failed", error);
      }
    }
  }

  function registerIn<T extends { readonly id: string }>(
    map: Map<string, T>,
    entry: T,
  ): () => void {
    map.set(entry.id, entry);
    emit();
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      // Only remove if this exact entry is still registered (protects hot-reload replacements).
      if (map.get(entry.id) === entry) {
        map.delete(entry.id);
        emit();
      }
    };
  }

  return {
    apiVersion: FDX_SIDEBAR_API_VERSION,
    registerWorkspaceMeta: (provider) => registerIn(metaProviders, provider),
    registerHoverCardSection: (provider) => registerIn(hoverCardSections, provider),
    registerWorkspaceAction: (action) => registerIn(workspaceActions, action),
    registerWorkspaceDrawer: (drawer) =>
      registerIn(workspaceDrawers, drawer as WorkspaceDrawerDefinition),
    notifyChange: emit,
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * Idempotent get-or-create accessor for the global FDX Sidebar Extension API v1 singleton.
 * Safe to invoke from any plugin even if that plugin loads before `fdx-sidebar`.
 */
export function getFdxSidebarApi(): FdxSidebarApiV1 {
  const host = globalThis as Record<PropertyKey, unknown>;
  const existing = host[FDX_SIDEBAR_API_SYMBOL] as FdxSidebarApiV1 | undefined;
  if (existing && existing.apiVersion === FDX_SIDEBAR_API_VERSION) {
    return existing;
  }
  const created = createFdxSidebarApi();
  host[FDX_SIDEBAR_API_SYMBOL] = created;
  return created;
}
