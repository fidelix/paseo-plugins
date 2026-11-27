import { type SettingsState, useSettings } from "@getpaseo/plugin/client";
import { useEffect, useMemo, useRef } from "react";
import type { ZodType, z } from "zod";
import type { SyncedSettings } from "../shared/synced-settings";

/**
 * Reads and writes the device copy of a synced document, and reconciles it with the owning host's copy:
 * whichever has the newer `updatedAt` wins and is written to the other. A host that just took over the view
 * holds an older (or never saved) copy, so the device copy wins and is pushed there instead of being replaced.
 * An edit made on another device reaches this one through the host copy.
 */
export function useSyncedSettings<Schema extends ZodType<{ updatedAt: number }>>(
  synced: SyncedSettings<Schema>,
): SettingsState<Schema> {
  const device = useSettings(synced.device);
  const host = useSettings(synced.host);
  const latest = useRef({ device, host });
  latest.current = { device, host };

  const deviceStamp = device.status === "ready" ? device.values.updatedAt : null;
  const hostStamp = host.status === "ready" ? host.values.updatedAt : null;
  const deviceRevision = device.status === "ready" ? device.revision : null;
  const hostRevision = host.status === "ready" ? host.revision : null;
  useEffect(() => {
    const { device, host } = latest.current;
    if (device.status !== "ready" || host.status !== "ready") return;
    if (host.values.updatedAt > device.values.updatedAt) void device.save(host.values, device.revision);
    else if (device.values.updatedAt > host.values.updatedAt) void host.save(device.values, host.revision);
  }, [deviceStamp, hostStamp, deviceRevision, hostRevision]);

  return useMemo(
    (): SettingsState<Schema> => ({
      ...device,
      save(values: z.output<Schema>, revision: string) {
        const previous = device.status === "ready" ? device.values.updatedAt : 0;
        return device.save({ ...values, updatedAt: Math.max(Date.now(), previous + 1) }, revision);
      },
    }),
    [device],
  );
}
