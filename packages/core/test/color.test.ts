import { describe, expect, it } from 'vitest';
import { hsvToHex, hsvToTuya, hsvToTuyaLegacy, tuyaToHsv } from '../src/index.js';

describe('colour encoding', () => {
  it('encodes the 12-character layout used by current bulbs', () => {
    expect(hsvToTuya({ h: 120, s: 100, v: 50 })).toBe('007803e801f4');
  });

  it('round-trips the 12-character layout', () => {
    const hsv = { h: 275, s: 64, v: 81 };
    expect(tuyaToHsv(hsvToTuya(hsv))).toEqual(hsv);
  });

  it('encodes and decodes the 14-character first-generation layout', () => {
    const encoded = hsvToTuyaLegacy({ h: 0, s: 100, v: 100 });
    expect(encoded).toBe('ff00000000ffff');
    expect(tuyaToHsv(encoded)).toEqual({ h: 0, s: 100, v: 100 });
  });

  it('clamps out-of-range input instead of producing garbage', () => {
    expect(hsvToTuya({ h: 999, s: 250, v: -5 })).toBe('016803e80000');
  });

  it('rejects values that are not colours', () => {
    expect(tuyaToHsv('white')).toBeNull();
    expect(tuyaToHsv(42)).toBeNull();
    expect(tuyaToHsv('abc')).toBeNull();
  });

  it('converts to hex for display', () => {
    expect(hsvToHex({ h: 0, s: 100, v: 100 })).toBe('#ff0000');
    expect(hsvToHex({ h: 360, s: 100, v: 100 })).toBe('#ff0000');
    expect(hsvToHex({ h: 210, s: 0, v: 100 })).toBe('#ffffff');
  });
});
