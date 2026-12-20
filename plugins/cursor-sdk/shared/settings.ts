import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const cursorSettings = defineSettings({
  id: "cursor-sdk",
  scope: "host",
  version: 1,
  schema: z
    .object({
      apiKey: z.string().min(1).optional(),
      // Local store retention (see server/retention.ts). 0 disables the
      // corresponding prune; unset means the built-in default. Daemon env
      // (CURSOR_SDK_STORE_RETENTION_DAYS, CURSOR_SDK_STORE_MAX_MB,
      // CURSOR_SDK_PERSIST_RUN_EVENTS) overrides these when set.
      storeRetentionDays: z.number().int().min(0).max(3650).optional(),
      storeMaxMb: z.number().int().min(0).max(10_000_000).optional(),
      persistRunEvents: z.boolean().optional(),
      // Code mode in Bypass sessions (see server/code-mode.ts). Unset means on.
      codeMode: z.boolean().optional(),
    })
    .strict(),
});
