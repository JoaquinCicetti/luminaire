// Colour helpers. The normalized model everywhere is h 0-360, s 0-100, v 0-100.
//
// Tuya bulbs encode colour in a DP as a hex string, in one of two layouts:
//   - newer bulbs (DP 24): HHHHSSSSVVVV, h 0-360, s and v 0-1000 (12 chars)
//   - first-gen bulbs (DP 5): RRGGBBHHHHSSVV, rgb 0-255, h 0-360, s and v 0-255 (14 chars)

import type { Hsv } from './types.js';

export const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));

const hex = (n: number, width: number): string => Math.round(n).toString(16).padStart(width, '0');

export function hsvToRgb({ h, s, v }: Hsv): { r: number; g: number; b: number } {
  const sat = clamp(s, 0, 100) / 100;
  const val = clamp(v, 0, 100) / 100;
  const hue = ((h % 360) + 360) % 360;
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
}

export function hsvToHex(hsv: Hsv): string {
  const { r, g, b } = hsvToRgb(hsv);
  return `#${hex(r, 2)}${hex(g, 2)}${hex(b, 2)}`;
}

/** Encode for newer bulbs: 12 hex chars. */
export function hsvToTuya({ h, s, v }: Hsv): string {
  return hex(clamp(h, 0, 360), 4) + hex(clamp(s * 10, 0, 1000), 4) + hex(clamp(v * 10, 0, 1000), 4);
}

/** Encode for first-gen bulbs: 14 hex chars. */
export function hsvToTuyaLegacy(hsv: Hsv): string {
  const { r, g, b } = hsvToRgb(hsv);
  return hex(r, 2) + hex(g, 2) + hex(b, 2) + hex(clamp(hsv.h, 0, 360), 4) + hex(clamp(hsv.s * 2.55, 0, 255), 2) + hex(clamp(hsv.v * 2.55, 0, 255), 2);
}

/** Decode either layout; null when the string is not a colour. */
export function tuyaToHsv(value: unknown): Hsv | null {
  if (typeof value !== 'string' || !/^[0-9a-f]+$/i.test(value)) return null;
  if (value.length === 12) {
    const h = parseInt(value.slice(0, 4), 16);
    const s = parseInt(value.slice(4, 8), 16);
    const v = parseInt(value.slice(8, 12), 16);
    return { h: clamp(h, 0, 360), s: clamp(Math.round(s / 10), 0, 100), v: clamp(Math.round(v / 10), 0, 100) };
  }
  if (value.length === 14) {
    const h = parseInt(value.slice(6, 10), 16);
    const s = parseInt(value.slice(10, 12), 16);
    const v = parseInt(value.slice(12, 14), 16);
    return { h: clamp(h, 0, 360), s: clamp(Math.round(s / 2.55), 0, 100), v: clamp(Math.round(v / 2.55), 0, 100) };
  }
  return null;
}

/**
 * Approximate on-screen colour of a white bulb at a given temperature
 * (0 = warm, 100 = cool). Used only to tint the UI.
 */
export function temperatureToHex(temperature: number): string {
  const t = clamp(temperature, 0, 100) / 100;
  const warm = [255, 178, 92];
  const cool = [205, 226, 255];
  const mix = (i: number): number => Math.round(warm[i]! + (cool[i]! - warm[i]!) * t);
  return `#${hex(mix(0), 2)}${hex(mix(1), 2)}${hex(mix(2), 2)}`;
}
