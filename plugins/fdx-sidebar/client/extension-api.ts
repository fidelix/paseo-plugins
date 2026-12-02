import { type ReactNode, useMemo, useSyncExternalStore } from "react";
import {
  type FdxSidebarApiV1,
  type FdxSidebarExtensionsSnapshot,
  type HoverCardSection,
  type WorkspaceActionDefinition,
  type WorkspaceDrawerDefinition,
  type WorkspaceExtensionContext,
  type WorkspaceMetaItem,
  getFdxSidebarApi,
} from "../shared/extension-api";

export type {
  ExtensionTone,
  FdxSidebarApiV1,
  FdxSidebarExtensionsSnapshot,
  HoverCardBlock,
  HoverCardSection,
  HoverCardSectionProvider,
  WorkspaceActionDefinition,
  WorkspaceActionGroup,
  WorkspaceDrawerBadge,
  WorkspaceDrawerRenderProps,
  WorkspaceExtensionContext,
  WorkspaceMetaItem,
  WorkspaceMetaProvider,
} from "../shared/extension-api";

export {
  FDX_SIDEBAR_API_SYMBOL,
  FDX_SIDEBAR_API_VERSION,
  getFdxSidebarApi,
} from "../shared/extension-api";

/** Client-narrowed drawer definition whose `renderContent` returns a `ReactNode`. */
export type ClientWorkspaceDrawerDefinition = WorkspaceDrawerDefinition<ReactNode>;

/** Ensures the global FDX Sidebar Extension API v1 singleton exists on `globalThis`. */
export function ensureFdxSidebarApi(): FdxSidebarApiV1 {
  return getFdxSidebarApi();
}

/** Subscribes a React component to all registered FDX Sidebar Extension API v1 providers. */
export function useSidebarExtensions(): FdxSidebarExtensionsSnapshot {
  const api = getFdxSidebarApi();
  return useSyncExternalStore(api.subscribe, api.getSnapshot, api.getSnapshot);
}

/** Evaluates all registered `registerWorkspaceMeta` providers for a workspace row. */
export function useWorkspaceMetaItems(ctx: WorkspaceExtensionContext): readonly WorkspaceMetaItem[] {
  const { metaProviders, version } = useSidebarExtensions();
  return useMemo(() => {
    void version;
    const items: WorkspaceMetaItem[] = [];
    for (const provider of metaProviders) {
      try {
        const result = provider.getItems(ctx);
        if (result && result.length > 0) items.push(...result);
      } catch (error) {
        console.error(`[fdx-sidebar] workspace meta provider "${provider.id}" failed`, error);
      }
    }
    return items;
  }, [metaProviders, version, ctx]);
}

/** Evaluates all registered `registerHoverCardSection` providers for Hover Card v2 / Mobile sheet. */
export function useHoverCardSections(ctx: WorkspaceExtensionContext): readonly HoverCardSection[] {
  const { hoverCardSections, version } = useSidebarExtensions();
  return useMemo(() => {
    void version;
    const sections: HoverCardSection[] = [];
    for (const provider of hoverCardSections) {
      try {
        const section = provider.getSection(ctx);
        if (section && section.blocks.length > 0) sections.push(section);
      } catch (error) {
        console.error(`[fdx-sidebar] hover card provider "${provider.id}" failed`, error);
      }
    }
    return sections;
  }, [hoverCardSections, version, ctx]);
}

/** Evaluates visible `registerWorkspaceAction` definitions for a workspace's `⋯` menu. */
export function useWorkspaceActions(
  ctx: WorkspaceExtensionContext,
): readonly WorkspaceActionDefinition[] {
  const { workspaceActions, version } = useSidebarExtensions();
  return useMemo(() => {
    void version;
    return workspaceActions.filter((action) => {
      if (!action.isVisible) return true;
      try {
        return action.isVisible(ctx);
      } catch (error) {
        console.error(`[fdx-sidebar] workspace action "${action.id}" visibility check failed`, error);
        return false;
      }
    });
  }, [workspaceActions, version, ctx]);
}

/** Returns registered workspace drawers typed for React rendering. */
export function useWorkspaceDrawers(): readonly ClientWorkspaceDrawerDefinition[] {
  const { workspaceDrawers } = useSidebarExtensions();
  return workspaceDrawers as readonly ClientWorkspaceDrawerDefinition[];
}
