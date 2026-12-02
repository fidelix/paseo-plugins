/** `color` at `alpha` opacity, or `fallback` when the color is not hex or rgb(). */
export function withAlpha(color: string, alpha: number, fallback: string): string {
  const value = color.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(value)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex].map((ch) => ch + ch).join("") : hex;
    const [r, g, b] = [0, 2, 4].map((start) => parseInt(full.slice(start, start + 2), 16));
    const base = full.length === 8 ? parseInt(full.slice(6, 8), 16) / 255 : 1;
    return `rgba(${r}, ${g}, ${b}, ${round(alpha * base)})`;
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(value);
  if (rgb) {
    const base = rgb[4] ? (rgb[4].endsWith("%") ? parseFloat(rgb[4]) / 100 : parseFloat(rgb[4])) : 1;
    return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${round(alpha * base)})`;
  }
  return fallback;
}

function round(value: number) {
  return Math.round(value * 1000) / 1000;
}
