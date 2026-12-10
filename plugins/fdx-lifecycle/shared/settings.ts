import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const lifecycleSettings = defineSettings({
  id: "preferences",
  scope: "host",
  version: 1,
  schema: z.object({
    /** Have agents set and update workspace stage metadata (`fdx.stage` / `fdx.stageDetail`) for the sidebar progress bar. */
    trackStage: z.boolean().default(false),
  }),
});

export type LifecycleSettings = z.output<typeof lifecycleSettings.schema>;

export const DEFAULT_LIFECYCLE_SETTINGS: LifecycleSettings = {
  trackStage: false,
};
