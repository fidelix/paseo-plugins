import { type SettingsDefinition, defineSettings } from "@getpaseo/plugin";
import { type ZodType, z } from "zod";

/** Last-writer-wins stamp (epoch ms) carried by every synced document; 0 means never edited. */
export const syncStamp = z.number().nonnegative().default(0);

/** One document stored twice: on this device (what the view renders) and on the host (how devices share it). */
export interface SyncedSettings<Schema extends ZodType<{ updatedAt: number }>> {
  readonly device: SettingsDefinition<Schema>;
  readonly host: SettingsDefinition<Schema>;
}

/**
 * A sidebar view renders once for every connected host, but Paseo binds it to one host's installation
 * (the first by server id), and host-scoped settings live on that host only. When that host goes away the
 * view moves to another host's installation and would read a different, usually empty, document.
 * Device-scoped documents are keyed by plugin id alone, so they survive that switch. Synced settings keep
 * the device copy as the source of truth and mirror it to whichever host currently owns the view.
 */
export function defineSyncedSettings<Schema extends ZodType<{ updatedAt: number }>>(definition: {
  id: string;
  version: number;
  schema: Schema;
}): SyncedSettings<Schema> {
  return {
    device: defineSettings({ ...definition, scope: "device" }),
    host: defineSettings({ ...definition, scope: "host" }),
  };
}
