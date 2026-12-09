/**
 * Applies an alpha channel to a `#rgb`, `#rrggbb`, `#rrggbbaa`, or `rgb(...)` theme color.
 * Falls back to `fallback` if the color format is unrecognized.
 */
export function withAlpha(color: string, alpha: number, fallback: string): string {
  const clamped = Math.max(0, Math.min(1, alpha));
  const hex = color.trim();
  if (hex.startsWith("#")) {
    const body = hex.slice(1);
    if (body.length === 3) {
      const r = parseInt(body[0] + body[0], 16);
      const g = parseInt(body[1] + body[1], 16);
      const b = parseInt(body[2] + body[2], 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return `rgba(${r}, ${g}, ${b}, ${clamped})`;
      }
    }
    if (body.length === 6 || body.length === 8) {
      const r = parseInt(body.slice(0, 2), 16);
      const g = parseInt(body.slice(2, 4), 16);
      const b = parseInt(body.slice(4, 6), 16);
      if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
        return `rgba(${r}, ${g}, ${b}, ${clamped})`;
      }
    }
  }
  const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(hex);
  if (rgbMatch) {
    return `rgba(${rgbMatch[1]}, ${rgbMatch[2]}, ${rgbMatch[3]}, ${clamped})`;
  }
  return fallback;
}
