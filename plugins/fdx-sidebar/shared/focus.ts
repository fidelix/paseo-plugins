import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { defineSyncedSettings, syncStamp } from "./synced-settings";

/** Synced project shortcuts (the tiles above the project switcher), as shared project keys in tile order. */
export const projectShortcutSettings = defineSyncedSettings({
  id: "project-shortcuts",
  version: 1,
  schema: z.object({
    projects: z.array(z.string()).default([]),
    updatedAt: syncStamp,
  }),
});

export type ProjectShortcutsState = z.output<typeof projectShortcutSettings.device.schema>;
export const EMPTY_PROJECT_SHORTCUTS: ProjectShortcutsState = projectShortcutSettings.device.schema.parse({});

/** Most shortcut tiles; Ctrl+1 to Ctrl+9 reach them. */
export const MAX_PROJECT_SHORTCUTS = 9;

/**
 * Which project owns the sidebar in project mode, per device: two devices can look at different projects.
 * `previous` is the project before it, for switching back.
 */
export const focusSettings = defineSettings({
  id: "focus",
  scope: "device",
  version: 1,
  schema: z.object({
    project: z.string().nullable().default(null),
    previous: z.string().nullable().default(null),
  }),
});
