// Device profiles: translate between raw Tuya data points and the normalized
// state/commands. The profile is picked from the configured device type, never
// guessed from the data points alone: DP 20 is "power" on a bulb but "voltage"
// on a metering plug.

import { clamp, hsvToTuya, hsvToTuyaLegacy, tuyaToHsv } from './color.js';
import { UnsupportedError } from './errors.js';
import type { Command, DeviceState, DeviceType, Dps, Hsv, LightState, Look, PlugState } from './types.js';

interface BulbLayout {
  power: string;
  mode: string;
  bright: string;
  temp: string;
  colour: string;
  brightMin: number;
  brightMax: number;
  tempMax: number;
  encodeColour: (hsv: Hsv) => string;
}

/** Bulbs on protocol 3.3 and later. */
const BULB_V2: BulbLayout = {
  power: '20',
  mode: '21',
  bright: '22',
  temp: '23',
  colour: '24',
  brightMin: 10,
  brightMax: 1000,
  tempMax: 1000,
  encodeColour: hsvToTuya,
};

/** First-generation bulbs. */
const BULB_V1: BulbLayout = {
  power: '1',
  mode: '2',
  bright: '3',
  temp: '4',
  colour: '5',
  brightMin: 25,
  brightMax: 255,
  tempMax: 255,
  encodeColour: hsvToTuyaLegacy,
};

const MAX_OUTLETS = 8;
const PLUG_COUNTDOWN_BASE = 9;
/** Metering DPs as [current mA, power W x10, voltage V x10]; newer plugs first. */
const PLUG_METER_LAYOUTS = [
  ['18', '19', '20'],
  ['4', '5', '6'],
] as const;

function bulbLayout(dps: Dps | null): BulbLayout {
  if (dps && dps[BULB_V2.power] === undefined && typeof dps[BULB_V1.power] === 'boolean') return BULB_V1;
  return BULB_V2;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function parseLight(dps: Dps): LightState {
  const m = bulbLayout(dps);
  const rawMode = dps[m.mode];
  const mode: LightState['mode'] = rawMode === 'colour' ? 'colour' : rawMode === 'white' || rawMode == null ? 'white' : 'other';
  const color = tuyaToHsv(dps[m.colour]);
  const b = num(dps[m.bright]);
  const whiteBrightness = b == null ? 100 : Math.round(clamp(((b - m.brightMin) / (m.brightMax - m.brightMin)) * 100, 0, 100));
  const t = num(dps[m.temp]);
  return {
    kind: 'light',
    on: dps[m.power] === true,
    mode,
    brightness: mode === 'colour' && color ? color.v : whiteBrightness,
    temperature: t == null ? 50 : Math.round(clamp((t / m.tempMax) * 100, 0, 100)),
    color,
  };
}

function plugOutletKeys(dps: Dps): string[] {
  const keys: string[] = [];
  for (let i = 1; i <= MAX_OUTLETS; i++) {
    if (typeof dps[String(i)] === 'boolean') keys.push(String(i));
    else break;
  }
  return keys.length ? keys : ['1'];
}

function parsePlug(dps: Dps): PlugState {
  const outlets = plugOutletKeys(dps).map((k) => dps[k] === true);
  const meter = PLUG_METER_LAYOUTS.find(([, power]) => num(dps[power]) != null);
  const power = meter ? num(dps[meter[1]]) : null;
  const voltage = meter ? num(dps[meter[2]]) : null;
  return {
    kind: 'plug',
    on: outlets.some(Boolean),
    outlets,
    countdown: num(dps[String(PLUG_COUNTDOWN_BASE)]),
    power: power == null ? null : power / 10,
    voltage: voltage == null ? null : voltage / 10,
    current: meter ? num(dps[meter[0]]) : null,
  };
}

/** Normalize raw data points for a device of the given type. */
export function parseState(type: DeviceType, dps: Dps | null): DeviceState | null {
  if (!dps || Object.keys(dps).length === 0) return null;
  return type === 'plug' ? parsePlug(dps) : parseLight(dps);
}

const pct = (value: number): number => clamp(Number.isFinite(value) ? value : 0, 0, 100);

function encodeLook(type: DeviceType, dps: Dps | null, look: Look): Dps {
  const m = bulbLayout(dps);
  if (!look.on) return { [m.power]: false };
  const out: Dps = { [m.power]: true };
  const scaleBright = (value: number): number => Math.round(m.brightMin + (pct(value) / 100) * (m.brightMax - m.brightMin));

  if (look.color && type === 'rgb') {
    out[m.mode] = 'colour';
    out[m.colour] = m.encodeColour({ ...look.color, v: Math.max(1, pct(look.brightness ?? look.color.v)) });
    return out;
  }
  // White bulbs get the colour's brightness and keep their own temperature.
  const brightness = look.brightness ?? look.color?.v;
  if (type === 'rgb') out[m.mode] = 'white';
  if (brightness != null) out[m.bright] = scaleBright(brightness);
  if (look.temperature != null) out[m.temp] = Math.round((pct(look.temperature) / 100) * m.tempMax);
  return out;
}

function encodeLight(type: DeviceType, dps: Dps | null, cmd: Command): Dps {
  const m = bulbLayout(dps);
  const state = dps ? parseLight(dps) : null;
  switch (cmd.type) {
    case 'power':
      return { [m.power]: cmd.on ?? !state?.on };
    case 'brightness':
      // In colour mode the white brightness DP is ignored by the bulb; the
      // level lives in the colour's value channel.
      if (state?.mode === 'colour' && state.color) {
        return { [m.colour]: m.encodeColour({ ...state.color, v: Math.max(1, pct(cmd.value)) }) };
      }
      return { [m.bright]: Math.round(m.brightMin + (pct(cmd.value) / 100) * (m.brightMax - m.brightMin)) };
    case 'temperature': {
      if (type === 'rgb') return { [m.mode]: 'white', [m.temp]: Math.round((pct(cmd.value) / 100) * m.tempMax) };
      return { [m.temp]: Math.round((pct(cmd.value) / 100) * m.tempMax) };
    }
    case 'color': {
      if (type !== 'rgb') throw new UnsupportedError('This light is white-only and cannot show colours');
      const v = cmd.v ?? state?.brightness ?? 100;
      return { [m.mode]: 'colour', [m.colour]: m.encodeColour({ h: cmd.h, s: cmd.s, v: Math.max(1, pct(v)) }) };
    }
    case 'look':
      return encodeLook(type, dps, cmd.look);
    case 'countdown':
      throw new UnsupportedError('Hardware countdown is only available on plugs; use a timer instead');
    case 'raw':
      return cmd.dps;
  }
}

function encodePlug(dps: Dps | null, cmd: Command): Dps {
  const keys = plugOutletKeys(dps ?? {});
  const state = dps ? parsePlug(dps) : null;
  const outletKey = (outlet: number): string => {
    if (!Number.isInteger(outlet) || outlet < 1 || outlet > keys.length) {
      throw new UnsupportedError(`This plug has ${keys.length} outlet(s)`);
    }
    return String(outlet);
  };
  switch (cmd.type) {
    case 'power': {
      if (cmd.outlet != null) {
        const key = outletKey(cmd.outlet);
        return { [key]: cmd.on ?? !(dps?.[key] === true) };
      }
      const on = cmd.on ?? !state?.on;
      return Object.fromEntries(keys.map((k) => [k, on]));
    }
    case 'look':
      return Object.fromEntries(keys.map((k) => [k, cmd.look.on]));
    case 'countdown': {
      const key = PLUG_COUNTDOWN_BASE + Number(outletKey(cmd.outlet ?? 1)) - 1;
      return { [String(key)]: Math.round(clamp(cmd.seconds, 0, 86400)) };
    }
    case 'raw':
      return cmd.dps;
    case 'brightness':
    case 'temperature':
    case 'color':
      throw new UnsupportedError('Plugs only switch on and off');
  }
}

/** Translate a normalized command into the data points to write. */
export function encodeCommand(type: DeviceType, dps: Dps | null, cmd: Command): Dps {
  return type === 'plug' ? encodePlug(dps, cmd) : encodeLight(type, dps, cmd);
}

/**
 * Guess the device type from live data points, to warn about a wrong setting.
 * Returns null when the data is not conclusive.
 */
export function suggestType(dps: Dps | null): DeviceType | null {
  if (!dps) return null;
  if (typeof dps['20'] === 'boolean') return typeof dps['24'] === 'string' ? 'rgb' : 'white';
  if (typeof dps['1'] !== 'boolean') return null;
  if (typeof dps['5'] === 'string' && tuyaToHsv(dps['5'])) return 'rgb';
  if (typeof dps['2'] === 'boolean' || typeof dps['9'] === 'number' || typeof dps['19'] === 'number') return 'plug';
  if (typeof dps['2'] === 'string' || typeof dps['3'] === 'number') return 'white';
  return 'plug';
}
