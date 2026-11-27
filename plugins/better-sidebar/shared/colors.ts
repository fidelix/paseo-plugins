import { z } from "zod";

const HEX = /^#[0-9a-f]{6}$/i;

/** A custom color as `#rrggbb`, stored lowercase. */
export const hexColor = z
  .string()
  .regex(HEX)
  .transform((value) => value.toLowerCase());

export function isHexColor(value: string | null | undefined): value is string {
  return typeof value === "string" && HEX.test(value);
}

/** Typed text (`#rgb`, `rrggbb`, with or without `#`) as `#rrggbb`, or null when it is not a color. */
export function normalizeHex(input: string): string | null {
  const raw = input.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(raw)) return `#${[...raw].map((digit) => digit + digit).join("")}`.toLowerCase();
  if (/^[0-9a-f]{6}$/i.test(raw)) return `#${raw}`.toLowerCase();
  return null;
}

/** HSL (hue in degrees, saturation and lightness 0 to 100) as `#rrggbb`. */
export function hslToHex(hue: number, saturation: number, lightness: number): string {
  const s = saturation / 100;
  const l = lightness / 100;
  const a = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + hue / 30) % 12;
    const value = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}
