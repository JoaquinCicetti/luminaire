import { describe, expect, it } from 'vitest';
import { UnsupportedError, encodeCommand, hsvToTuya, parseState, suggestType } from '../src/index.js';
import type { Dps } from '../src/index.js';

const bulb: Dps = { '20': true, '21': 'white', '22': 505, '23': 1000, '24': hsvToTuya({ h: 200, s: 80, v: 60 }) };
const colourBulb: Dps = { ...bulb, '21': 'colour' };
const legacyBulb: Dps = { '1': true, '2': 'white', '3': 140, '4': 0, '5': 'ff00000000ffff' };
const meterPlug: Dps = { '1': true, '9': 0, '18': 455, '19': 1003, '20': 2204 };
const strip: Dps = { '1': true, '2': false, '3': true, '9': 0, '10': 0, '11': 0 };

describe('parseState', () => {
  it('normalizes a current-generation bulb', () => {
    expect(parseState('rgb', bulb)).toEqual({ kind: 'light', on: true, mode: 'white', brightness: 50, temperature: 100, color: { h: 200, s: 80, v: 60 } });
  });

  it('reports the colour value as brightness in colour mode', () => {
    expect(parseState('rgb', colourBulb)).toMatchObject({ mode: 'colour', brightness: 60 });
  });

  it('normalizes a first-generation bulb', () => {
    expect(parseState('rgb', legacyBulb)).toMatchObject({ on: true, brightness: 50, temperature: 0, color: { h: 0, s: 100, v: 100 } });
  });

  it('reads a metering plug: DP 20 is voltage there, not power', () => {
    expect(parseState('plug', meterPlug)).toEqual({ kind: 'plug', on: true, outlets: [true], countdown: 0, power: 100.3, voltage: 220.4, current: 455 });
  });

  it('reads every outlet of a power strip', () => {
    expect(parseState('plug', strip)).toMatchObject({ on: true, outlets: [true, false, true], power: null });
  });

  it('has no state before the device has reported anything', () => {
    expect(parseState('rgb', null)).toBeNull();
    expect(parseState('plug', {})).toBeNull();
  });
});

describe('encodeCommand', () => {
  it('toggles power when no value is given', () => {
    expect(encodeCommand('rgb', bulb, { type: 'power' })).toEqual({ '20': false });
    expect(encodeCommand('rgb', legacyBulb, { type: 'power', on: false })).toEqual({ '1': false });
  });

  it('scales white brightness into the bulb range', () => {
    expect(encodeCommand('rgb', bulb, { type: 'brightness', value: 100 })).toEqual({ '22': 1000 });
    expect(encodeCommand('rgb', bulb, { type: 'brightness', value: 0 })).toEqual({ '22': 10 });
    expect(encodeCommand('rgb', legacyBulb, { type: 'brightness', value: 100 })).toEqual({ '3': 255 });
  });

  it('dims through the colour value in colour mode', () => {
    expect(encodeCommand('rgb', colourBulb, { type: 'brightness', value: 25 })).toEqual({ '24': hsvToTuya({ h: 200, s: 80, v: 25 }) });
  });

  it('switches to white when the temperature is set', () => {
    expect(encodeCommand('rgb', colourBulb, { type: 'temperature', value: 0 })).toEqual({ '21': 'white', '23': 0 });
  });

  it('keeps the current level when only hue and saturation change', () => {
    expect(encodeCommand('rgb', bulb, { type: 'color', h: 10, s: 90 })).toEqual({ '21': 'colour', '24': hsvToTuya({ h: 10, s: 90, v: 50 }) });
  });

  it('refuses colour on a white-only bulb', () => {
    expect(() => encodeCommand('white', bulb, { type: 'color', h: 10, s: 90 })).toThrow(UnsupportedError);
  });

  it('applies a whole look in one write', () => {
    expect(encodeCommand('rgb', bulb, { type: 'look', look: { on: true, color: { h: 300, s: 100, v: 80 } } })).toEqual({
      '20': true,
      '21': 'colour',
      '24': hsvToTuya({ h: 300, s: 100, v: 80 }),
    });
    expect(encodeCommand('rgb', bulb, { type: 'look', look: { on: true, brightness: 100, temperature: 50 } })).toEqual({
      '20': true,
      '21': 'white',
      '22': 1000,
      '23': 500,
    });
    expect(encodeCommand('rgb', bulb, { type: 'look', look: { on: false } })).toEqual({ '20': false });
  });

  it('switches all outlets, or just one', () => {
    expect(encodeCommand('plug', strip, { type: 'power', on: false })).toEqual({ '1': false, '2': false, '3': false });
    expect(encodeCommand('plug', strip, { type: 'power', outlet: 2 })).toEqual({ '2': true });
    expect(() => encodeCommand('plug', strip, { type: 'power', outlet: 4 })).toThrow(UnsupportedError);
  });

  it('sets a plug countdown and rejects light commands on plugs', () => {
    expect(encodeCommand('plug', meterPlug, { type: 'countdown', seconds: 600 })).toEqual({ '9': 600 });
    expect(() => encodeCommand('plug', meterPlug, { type: 'brightness', value: 50 })).toThrow(UnsupportedError);
  });
});

describe('suggestType', () => {
  it('recognizes each kind of device from its data points', () => {
    expect(suggestType(bulb)).toBe('rgb');
    expect(suggestType({ '20': true, '22': 500, '23': 0 })).toBe('white');
    expect(suggestType(legacyBulb)).toBe('rgb');
    expect(suggestType(meterPlug)).toBe('plug');
    expect(suggestType(strip)).toBe('plug');
    expect(suggestType(null)).toBeNull();
  });
});
