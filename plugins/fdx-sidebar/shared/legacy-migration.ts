import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/**
 * Device-scoped tracker for one-time migrations from `better-sidebar` into `fdx-sidebar`
 * workspace metadata (`fdx.parentWorkspaceId` / `fdx.detached`).
 *
 * Recording each migrated workspace key prevents stale `hierarchy.json` entries from ever
 * overwriting future manual parent changes or resets.
 */
export const legacyMigrationSettings = defineSettings({
  id: "legacy-migration",
  version: 1,
  scope: "device",
  schema: z.object({
    migratedHierarchyKeys: z.array(z.string()).default([]),
  }),
});

export type LegacyMigrationState = z.output<typeof legacyMigrationSettings.schema>;
