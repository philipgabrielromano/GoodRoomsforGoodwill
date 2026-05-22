// Storage choice: the DB keeps colors as Tailwind-style HSL strings ("H S% L%")
// because index.css consumes them via `hsl(var(--primary))`. The admin form is
// the only place that talks HEX — we convert HEX→HSL on save and HSL→HEX on
// load. Nothing else in the app needs to know about HEX.

export const HEX_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function isValidHex(v: string | null | undefined): boolean {
  return typeof v === "string" && HEX_RE.test(v.trim());
}

function normalizeHex(input: string): string | null {
  const v = input.trim().replace(/^#/, "");
  if (v.length === 3) {
    return v.split("").map(c => c + c).join("").toLowerCase();
  }
  if (v.length === 6) return v.toLowerCase();
  return null;
}

// Expand any accepted HEX (with/without #, 3- or 6-digit) to a 6-digit `#rrggbb`
// string suitable for <input type="color">, which does not accept shorthand.
export function expandHexForPicker(input: string | null | undefined): string | null {
  if (!input) return null;
  const norm = normalizeHex(input);
  return norm ? `#${norm}` : null;
}

export function hexToHslString(hex: string): string | null {
  const norm = normalizeHex(hex);
  if (!norm) return null;
  const r = parseInt(norm.slice(0, 2), 16) / 255;
  const g = parseInt(norm.slice(2, 4), 16) / 255;
  const b = parseInt(norm.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h *= 60;
  }
  return `${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
}

const HSL_STRING_RE = /^\s*(\d{1,3})\s+(\d{1,3})%\s+(\d{1,3})%\s*$/;

export function hslStringToHex(hsl: string | null | undefined): string | null {
  if (!hsl) return null;
  const m = HSL_STRING_RE.exec(hsl);
  if (!m) return null;
  const h = Number(m[1]) / 360;
  const s = Number(m[2]) / 100;
  const l = Number(m[3]) / 100;
  if (h < 0 || h > 1 || s < 0 || s > 1 || l < 0 || l > 1) return null;

  function hue2rgb(p: number, q: number, t: number) {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  }

  let r: number, g: number, b: number;
  if (s === 0) {
    r = g = b = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1 / 3);
  }
  const toHex = (n: number) => Math.round(n * 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}
