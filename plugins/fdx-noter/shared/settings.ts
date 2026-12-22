import { defineSettings, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
import { DEFAULT_LABELS, labelSchema, MAX_LABELS } from "./labels.ts";

export const SILENCE_OPTIONS_MS = [1500, 2500, 3000, 5000, 8000, 10000, 15000, 30000];

export const prefsSchema = z.object({
  /** Open the note field as soon as text is selected; off shows the small bar first. */
  openOnSelect: z.boolean().default(true),
  /** `button`: the mic and Space start dictation. `auto`: it starts when the field opens. */
  voice: z.enum(["off", "button", "auto"]).default("button"),
  voiceSilenceMs: z.number().refine(ms => SILENCE_OPTIONS_MS.includes(ms)).default(5000),
  /** Save after dictation ends, and when the field loses the selection, instead of discarding. */
  autoSave: z.boolean().default(true),
  /** Put the cursor in the message box after a note is added. */
  focusComposer: z.boolean().default(false),
  /** Show notes as rows inside the message box on desktop and web. */
  composerRows: z.boolean().default(true),
  labels: z.array(labelSchema).min(1).max(MAX_LABELS).default(DEFAULT_LABELS),
});

export type NoterPrefs = z.infer<typeof prefsSchema>;

export const DEFAULT_PREFS: NoterPrefs = prefsSchema.parse({});

export const noterSettings = defineSettings({
  id: "preferences",
  scope: "host",
  version: 2,
  schema: prefsSchema,
  // Version 1 stored auto-save off as its default; version 2 turns it on.
  migrate: (values, fromVersion) =>
    fromVersion < 2 && values && typeof values === "object" ? { ...values, autoSave: true } : values,
});

/** Pushes the saved preferences now and after every save. */
export const prefsWatch = defineSubscription({
  name: "noter.prefs",
  input: z.object({}),
  event: prefsSchema,
});
