import type { PluginSidebarViewProps, ProjectRef, WorkspaceRef } from "@getpaseo/plugin/client";
import * as client from "@getpaseo/plugin/client";
import * as ui from "@getpaseo/plugin/client/ui";
import type { ComponentType } from "react";
import { CAN_OPEN_APP_PATH, openAppPath } from "./web";

type Navigation = PluginSidebarViewProps["navigation"];

/**
 * Paseo's `WorkspaceRowBadges`: every other plugin's badges for a workspace, as Paseo's own rows draw them.
 * Null in apps that predate it. Each badge renders bare, so a plugin with nothing to show leaves no gap.
 */
export const PluginRowBadges =
  (ui as { WorkspaceRowBadges?: ComponentType<{ workspace: WorkspaceRef }> }).WorkspaceRowBadges ?? null;

const useBadgeItems = (client as { useWorkspaceRowBadgeItems?: () => readonly unknown[] }).useWorkspaceRowBadgeItems;

/** Whether any plugin adds row badges; Paseo's list of them where the app has it, else whether it can draw them. */
export function useHasPluginRowBadges(): boolean {
  return useBadgeItems ? useBadgeItems().length > 0 : PluginRowBadges !== null;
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
