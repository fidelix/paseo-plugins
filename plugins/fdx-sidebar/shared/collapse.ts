import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** Explicit choices: id → collapsed. Ids without a choice follow `collapsedByDefault`. */
const choices = z.record(z.string(), z.boolean()).default({});

/**
 * Device-scoped collapse state. Each map holds what the user chose for a heading, so flipping
 * `collapsedByDefault` changes only headings never toggled and keeps every choice.
 * `groups` holds group ids; `projects` holds project keys (`ProjectRef.key`, host-qualified);
 * `sections` holds status and label section keys (`status:<bucket>`, `label:<label key>`, `unlabelled`);
 * `pinned` is the Pinned section's choice, null when never toggled.
 */
export const collapseSettings = defineSettings({
  id: "collapse",
  scope: "device",
  version: 1,
  schema: z.object({
    groups: choices,
    projects: choices,
    sections: choices,
    /** Explicit child-workspace subtree collapse state per parent workspace ref key. */
    children: choices,
    pinned: z.boolean().nullable().default(null),
    collapsedByDefault: z.boolean().default(false),
  }),
});

export type CollapseState = z.output<typeof collapseSettings.schema>;
export type CollapseKind = "groups" | "projects" | "sections" | "children";

export const EMPTY_COLLAPSE: CollapseState = collapseSettings.schema.parse({});
