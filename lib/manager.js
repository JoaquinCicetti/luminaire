// Device manager: wraps tuyapi with a pooled, lazily-connected client per device,
// normalizes state to { on, mode, brightness, temperature, color } and translates
// our normalized control commands into the right DPS for the device generation.

import TuyAPI from 'tuyapi';
import { hsvToTuya, tuyaToHsv, clamp } from './color.js';

// Two common DPS layouts. Newer bulbs (protocol 3.3+) use the 20-series;
// first-gen bulbs use the low indices. We pick per-device from the live dps.
const DPS_NEW = { power: '20', mode: '21', bright: '22', temp: '23', colour: '24', brightMin: 10, brightMax: 1000, tempMax: 1000 };
const DPS_OLD = { power: '1', mode: '2', bright: '3', temp: '4', colour: '5', brightMin: 25, brightMax: 255, tempMax: 255 };

const CONNECT_TIMEOUT_MS = 6000;
const COMMAND_TIMEOUT_MS = 6000;

// id -> { api, dev, connected, lastDps, lastState }
const clients = new Map();

function withTimeout(promise, ms, label) {
  let t;
  const timeout = new Promise((_, reject) => {
    t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

function sameConfig(a, b) {
  return a && b && a.id === b.id && a.key === b.key && a.ip === b.ip && (a.version || '3.3') === (b.version || '3.3');
}

function getClient(dev) {
  let c = clients.get(dev.id);
  if (c && sameConfig(c.dev, dev)) return c;
  // Config changed (or first use) — rebuild the client.
  if (c) { try { c.api.disconnect(); } catch { /* ignore */ } }
  const api = new TuyAPI({ id: dev.id, key: dev.key, ip: dev.ip, version: dev.version || '3.3' });
  c = { api, dev, connected: false, lastDps: null, lastState: null };
  api.on('connected', () => { c.connected = true; });
  api.on('disconnected', () => { c.connected = false; });
  api.on('error', () => { c.connected = false; });
  const absorb = (data) => {
    if (data && data.dps) {
      c.lastDps = { ...(c.lastDps || {}), ...data.dps };
      c.lastState = parseState(c.lastDps);
    }
  };
  api.on('data', absorb);
  api.on('dp-refresh', absorb);
  clients.set(dev.id, c);
  return c;
}

async function ensureConnected(c) {
  if (!c.dev.key) {
    throw new Error('No local key set for this device — extract it with the tuya-cli wizard (see README), then add it in Settings.');
  }
  if (c.connected) return;
  if (!c.dev.ip) {
    // No IP on file — try a discovery-based find (slow; requires the device be broadcasting).
    await withTimeout(c.api.find({ timeout: 5 }), CONNECT_TIMEOUT_MS, 'find');
  }
  await withTimeout(c.api.connect(), CONNECT_TIMEOUT_MS, 'connect');
}

function dpsMap(dps) {
  if (dps && dps['20'] !== undefined) return DPS_NEW;
  if (dps && dps['1'] !== undefined) return DPS_OLD;
  return DPS_NEW; // sensible default for modern bulbs
}

function parseState(dps) {
  if (!dps || typeof dps !== 'object') return null;
  const m = dpsMap(dps);
  const on = Boolean(dps[m.power]);
  const mode = dps[m.mode] ?? null;
  const b = dps[m.bright];
  const brightness = b == null ? null
    : Math.round(clamp(((b - m.brightMin) / (m.brightMax - m.brightMin)) * 100, 0, 100));
  const t = dps[m.temp];
  const temperature = t == null ? null : Math.round(clamp((t / m.tempMax) * 100, 0, 100));
  const color = tuyaToHsv(dps[m.colour]);
  return { on, mode, brightness, temperature, color };
}

/** Force a live poll and return normalized state. Throws if the device is unreachable. */
export async function refresh(dev) {
  const c = getClient(dev);
  await ensureConnected(c);
  const dps = await withTimeout(c.api.get({ schema: true }), COMMAND_TIMEOUT_MS, 'get');
  if (dps && typeof dps === 'object') {
    c.lastDps = { ...(c.lastDps || {}), ...dps };
    c.lastState = parseState(c.lastDps);
  }
  return c.lastState;
}

/** Cached view — never forces a connection. Used for the list endpoint. */
export function cachedState(dev) {
  const c = clients.get(dev.id);
  return {
    online: Boolean(c && c.connected),
    state: c ? c.lastState : null,
  };
}

async function ensureMapKnown(c) {
  // Make sure we've seen the dps at least once so brightness scaling & the
  // power/colour indices are correct for this device generation.
  if (!c.lastDps) {
    try {
      const dps = await withTimeout(c.api.get({ schema: true }), COMMAND_TIMEOUT_MS, 'get');
      if (dps && typeof dps === 'object') {
        c.lastDps = dps;
        c.lastState = parseState(dps);
      }
    } catch { /* fall back to defaults */ }
  }
}

export async function setPower(dev, on) {
  const c = getClient(dev);
  await ensureConnected(c);
  await ensureMapKnown(c);
  const m = dpsMap(c.lastDps);
  const value = on === undefined ? !Boolean(c.lastDps?.[m.power]) : Boolean(on);
  await withTimeout(c.api.set({ dps: Number(m.power), set: value }), COMMAND_TIMEOUT_MS, 'set power');
  return refresh(dev);
}

export async function setBrightness(dev, pct) {
  const c = getClient(dev);
  await ensureConnected(c);
  await ensureMapKnown(c);
  const m = dpsMap(c.lastDps);
  const raw = Math.round(m.brightMin + (clamp(pct, 0, 100) / 100) * (m.brightMax - m.brightMin));
  await withTimeout(c.api.set({ dps: Number(m.bright), set: raw }), COMMAND_TIMEOUT_MS, 'set brightness');
  return refresh(dev);
}

export async function setTemperature(dev, pct) {
  const c = getClient(dev);
  await ensureConnected(c);
  await ensureMapKnown(c);
  const m = dpsMap(c.lastDps);
  const raw = Math.round(clamp(pct, 0, 100) / 100 * m.tempMax);
  // Switch to white mode so the temperature actually takes visible effect.
  await withTimeout(c.api.set({ multiple: true, data: { [m.mode]: 'white', [m.temp]: raw } }), COMMAND_TIMEOUT_MS, 'set temperature');
  return refresh(dev);
}

export async function setColor(dev, hsv) {
  const c = getClient(dev);
  await ensureConnected(c);
  await ensureMapKnown(c);
  const m = dpsMap(c.lastDps);
  // Colour only shows in 'colour' mode, so set mode + colour together.
  await withTimeout(
    c.api.set({ multiple: true, data: { [m.mode]: 'colour', [m.colour]: hsvToTuya(hsv) } }),
    COMMAND_TIMEOUT_MS, 'set color',
  );
  return refresh(dev);
}

export async function setRaw(dev, dps) {
  const c = getClient(dev);
  await ensureConnected(c);
  const data = {};
  for (const [k, v] of Object.entries(dps)) data[String(k)] = v;
  await withTimeout(c.api.set({ multiple: true, data }), COMMAND_TIMEOUT_MS, 'set raw');
  return refresh(dev);
}

/** Drop a client (e.g. on device delete) so its socket closes. */
export function forget(id) {
  const c = clients.get(id);
  if (c) { try { c.api.disconnect(); } catch { /* ignore */ } clients.delete(id); }
}
