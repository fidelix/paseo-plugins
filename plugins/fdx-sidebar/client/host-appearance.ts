import type { PluginTheme } from "@getpaseo/plugin";
import { useSyncExternalStore } from "react";
import { readLocalStorage } from "./web";

/**
 * Paseo's per-device host appearance (Settings > Hosts: color, icon, badge), which the plugin API does not
 * expose. Read from the host registry the app keeps in local storage, web only; null elsewhere or when the
 * record cannot be read, and the view falls back to its own host colors.
 */

const REGISTRY_KEY = "@paseo:daemon-registry";
const POLL_MS = 3000;

const IDENTITY_COLORS = ["violet", "sky", "emerald", "orange", "pink", "indigo", "teal", "red", "amber", "blue"] as const;
type IdentityColor = (typeof IDENTITY_COLORS)[number];

/** Paseo's identity colors as foreground (a glyph or label on the row), per color scheme. */
const FOREGROUND: Record<"light" | "dark", Record<IdentityColor, string>> = {
  light: {
    violet: "#6d49b5",
    sky: "#3d6985",
    emerald: "#3e6e5d",
    orange: "#845838",
    pink: "#974168",
    indigo: "#5251c2",
    teal: "#3e6d6c",
    red: "#9c4243",
    amber: "#716239",
    blue: "#39649e",
  },
  dark: {
    violet: "#a392d5",
    sky: "#6aa6ce",
    emerald: "#6cae96",
    orange: "#cc8f64",
    pink: "#d87da3",
    indigo: "#9299d5",
    teal: "#6cacab",
    red: "#d88381",
    amber: "#b29d64",
    blue: "#7ba1d5",
  },
};

/** Paseo's host icons as the Lucide glyphs it draws them with. */
const HOST_ICONS: Record<string, string> = {
  server: "Server",
  laptop: "Laptop",
  desktop: "Monitor",
  mini: "Computer",
  workstation: "PcCase",
  cloud: "Cloud",
  container: "Container",
  board: "Cpu",
  terminal: "Terminal",
};

export interface PaseoHostAppearance {
  readonly color: IdentityColor | "none";
  /** Lucide icon name. */
  readonly icon: string;
  /** Paseo's badge setting, resolved: hidden for the local host and name for remote ones unless set. */
  readonly display: "name" | "icon" | "hidden";
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const LOOPBACK = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

function isLocal(connections: unknown): boolean {
  if (!Array.isArray(connections)) return false;
  return connections.some(
    (connection) =>
      isObject(connection) &&
      (connection.type === "directSocket" ||
        connection.type === "directPipe" ||
        (connection.type === "directTcp" && typeof connection.endpoint === "string" && LOOPBACK.test(connection.endpoint))),
  );
}

function parse(raw: string | null): ReadonlyMap<string, PaseoHostAppearance> | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const hosts = Array.isArray(data) ? data : isObject(data) && Array.isArray(data.hosts) ? data.hosts : null;
  if (!hosts) return null;
  const map = new Map<string, PaseoHostAppearance>();
  for (const host of hosts) {
    if (!isObject(host) || typeof host.serverId !== "string" || !isObject(host.appearance)) continue;
    const { color, icon, badgeDisplay } = host.appearance;
    map.set(host.serverId, {
      color: IDENTITY_COLORS.includes(color as IdentityColor) ? (color as IdentityColor) : "none",
      icon: (typeof icon === "string" && HOST_ICONS[icon]) || HOST_ICONS.server!,
      display:
        badgeDisplay === "name" || badgeDisplay === "icon" || badgeDisplay === "hidden"
          ? badgeDisplay
          : isLocal(host.connections)
            ? "hidden"
            : "name",
    });
  }
  return map.size > 0 ? map : null;
}

let raw: string | null = null;
let snapshot: ReadonlyMap<string, PaseoHostAppearance> | null = null;
const listeners = new Set<() => void>();
let poll: ReturnType<typeof setInterval> | null = null;

function refresh(): void {
  const next = readLocalStorage(REGISTRY_KEY);
  if (next === raw) return;
  raw = next;
  snapshot = parse(next);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  refresh();
  poll ??= setInterval(refresh, POLL_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && poll) {
      clearInterval(poll);
      poll = null;
    }
  };
}

const read = () => snapshot;

export function usePaseoHostAppearance(): ReadonlyMap<string, PaseoHostAppearance> | null {
  return useSyncExternalStore(subscribe, read, read);
}

/** A dark theme has a dark list surface. */
export function isDark(theme: PluginTheme): boolean {
  const hex = /^#([0-9a-f]{6})/i.exec(theme.colors.surface0)?.[1];
  if (!hex) return true;
  const value = Number.parseInt(hex, 16);
  const luminance = 0.2126 * ((value >> 16) & 255) + 0.7152 * ((value >> 8) & 255) + 0.0722 * (value & 255);
  return luminance < 128;
}

/** The host's color as Paseo paints its badge: the identity color for the theme, or muted. */
export function paseoHostColor(appearance: PaseoHostAppearance, theme: PluginTheme): string {
  if (appearance.color === "none") return theme.colors.foregroundMuted;
  return FOREGROUND[isDark(theme) ? "dark" : "light"][appearance.color];
}
