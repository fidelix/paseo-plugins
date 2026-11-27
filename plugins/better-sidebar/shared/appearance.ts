import { z } from "zod";
import { GROUP_COLORS, groupIcon } from "./groups";
import { defineSyncedSettings, syncStamp } from "./synced-settings";

/** A heading's color and icon, as on groups. Both default to none. */
const appearance = z.object({
  color: z.enum(GROUP_COLORS).nullable().default(null),
  icon: groupIcon.nullable().default(null),
});
export type Appearance = z.output<typeof appearance>;

export const NO_APPEARANCE: Appearance = { color: null, icon: null };

/**
 * Synced (shared across devices) heading appearance for projects and the Pinned section.
 * `projects` maps a project key (`ProjectRef.key`, host-qualified) to its appearance; unmapped projects have none.
 * Paseo's own project icon is not readable or settable from plugins (SDK 0.18.0).
 */
export const appearanceSettings = defineSyncedSettings({
  id: "appearance",
  version: 1,
  schema: z.object({
    projects: z.record(z.string(), appearance).default({}),
    pinned: appearance.default(NO_APPEARANCE),
    updatedAt: syncStamp,
  }),
});

export type AppearanceDocument = z.output<typeof appearanceSettings.device.schema>;

export const EMPTY_APPEARANCE: AppearanceDocument = appearanceSettings.device.schema.parse({});

/** True when the appearance sets neither a color nor an icon. */
export function isEmptyAppearance(value: Appearance): boolean {
  return value.color === null && value.icon === null;
}
