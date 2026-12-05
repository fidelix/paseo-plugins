import { z } from "zod";
import { defineSyncedSettings, syncStamp } from "./synced-settings";

/**
 * Synced (shared across devices) manual workspace order for "Manual order", keyed by project key
 * (`ProjectRef.key`), as workspace ref keys. Unlisted workspaces keep their sort-order slot (see `applyStoredOrder`).
 */
export const workspaceOrderSettings = defineSyncedSettings({
  id: "workspace-order",
  version: 1,
  schema: z.object({
    projects: z.record(z.string(), z.array(z.string())).default({}),
    updatedAt: syncStamp,
  }),
});

export type WorkspaceOrderState = z.output<typeof workspaceOrderSettings.device.schema>;

export const EMPTY_WORKSPACE_ORDER: WorkspaceOrderState = workspaceOrderSettings.device.schema.parse({});
