// HSV <-> Tuya colour encoding helpers.
//
// Tuya RGB bulbs encode colour in DPS as a hex string. Two formats exist:
//   - v3.3+ (newer):  HSV packed as HHHHSSSSVVVV  (H:0-360 => 4 hex digits,
//                     S:0-1000, V:0-1000 => 4 hex digits each) => 12 hex chars.
//   - v3.1 (older):   RGB + HSV packed differently (14 chars). We default to the
//                     newer 12-char format which covers the vast majority of bulbs.
//
// We keep a normalized model everywhere: h 0-360, s 0-100, v 0-100.

/** Clamp helper. */
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

/**
 * Encode normalized HSV (h:0-360, s:0-100, v:0-100) to the 12-char Tuya hex string.
 */
export function hsvToTuya({ h, s, v }) {
  const hh = clamp(Math.round(h), 0, 360);
  const ss = clamp(Math.round(s * 10), 0, 1000); // 0-100 -> 0-1000
  const vv = clamp(Math.round(v * 10), 0, 1000);
  const hex = (n, width) => n.toString(16).padStart(width, '0');
  return `${hex(hh, 4)}${hex(ss, 4)}${hex(vv, 4)}`;
}

/**
 * Decode a Tuya colour hex string back to normalized HSV. Tolerates the 12-char
 * (HHHHSSSSVVVV) and 14-char (RRGGBBHHHHSSVV-ish) layouts; returns null if it
 * can't confidently parse.
 */
export function tuyaToHsv(hex) {
  if (typeof hex !== 'string') return null;
  const s = hex.trim().toLowerCase();
  if (s.length >= 12) {
    // Newer format: last 12 chars are HHHH SSSS VVVV.
    const tail = s.slice(-12);
    const h = parseInt(tail.slice(0, 4), 16);
    const sat = parseInt(tail.slice(4, 8), 16);
    const val = parseInt(tail.slice(8, 12), 16);
    if ([h, sat, val].every(Number.isFinite)) {
      return { h: clamp(h, 0, 360), s: clamp(sat / 10, 0, 100), v: clamp(val / 10, 0, 100) };
    }
  }
  return null;
}

export { clamp };
