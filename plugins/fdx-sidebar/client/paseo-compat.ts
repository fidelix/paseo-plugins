import type { PluginTheme } from "@getpaseo/plugin";
import type { PluginSidebarViewProps, ProjectRef, WorkspaceRef } from "@getpaseo/plugin/client";
import * as client from "@getpaseo/plugin/client";
import * as ui from "@getpaseo/plugin/client/ui";
import type { ComponentType } from "react";
import { BridgedRowBadges, useHasBridgedRowBadges } from "./badge-bridge";
import { CAN_OPEN_APP_PATH, IS_WEB, openAppPath } from "./web";

type Navigation = PluginSidebarViewProps["navigation"];

/** Takes `theme` too, which Paseo's ignores. */
type RowBadgesComponent = ComponentType<{ workspace: WorkspaceRef; theme: PluginTheme }>;

const OfficialRowBadges = (ui as { WorkspaceRowBadges?: RowBadgesComponent }).WorkspaceRowBadges;

/** Whether the row badges come from Paseo's `WorkspaceRowBadges`; otherwise the bridge draws them on web. */
export const OFFICIAL_ROW_BADGES = OfficialRowBadges !== undefined;

/**
 * Every other plugin's badges for a workspace, as Paseo's own rows draw them: Paseo's `WorkspaceRowBadges`,
 * else the bridge on web, else null. Each badge renders bare, so a plugin with nothing to show leaves no gap.
 */
export const PluginRowBadges: RowBadgesComponent | null =
  OfficialRowBadges ?? (IS_WEB ? BridgedRowBadges : null);

const useBadgeItems = (client as { useWorkspaceRowBadgeItems?: () => readonly unknown[] }).useWorkspaceRowBadgeItems;

/** Whether any plugin adds row badges; Paseo's list of them where the app has it, else the bridge's. */
export function useHasPluginRowBadges(): boolean {
  if (useBadgeItems) return useBadgeItems().length > 0;
  if (OfficialRowBadges) return true;
  return useHasBridgedRowBadges();
}

/** Paseo's settings page for a project, where it can be renamed or removed. */
export type OpenProjectSettings = (reference: ProjectRef) => void;

/**
 * Paseo's `navigation.openProjectSettings` where the app has it, else its settings route on web.
 * Undefined on native apps that predate it.
 */
export function projectSettingsOpener(navigation: Navigation): OpenProjectSettings | undefined {
  const current = navigation as Navigation & { openProjectSettings?: OpenProjectSettings };
  if (current.openProjectSettings) return (reference) => current.openProjectSettings?.(reference);
  if (!CAN_OPEN_APP_PATH) return undefined;
  return (reference) => {
    openAppPath(`/settings/hosts/${encodeURIComponent(reference.hostId)}/projects/${encodeURIComponent(reference.id)}`);
  };
}
