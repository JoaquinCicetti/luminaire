// tuya-light backend — Express server exposing the API in API.md and serving
// the static dashboard from public/.

import express from 'express';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadDevices, saveDevices, loadGroups, saveGroups } from './lib/store.js';
import * as tuya from './lib/manager.js';
import { discover } from './lib/discovery.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;

// --- logging -------------------------------------------------------------
const ts = () => new Date().toISOString().slice(11, 23); // HH:MM:SS.mmm
const log = (...a) => console.log(`\x1b[90m${ts()}\x1b[0m`, ...a);
const logErr = (...a) => console.error(`\x1b[90m${ts()}\x1b[0m \x1b[31m✗\x1b[0m`, ...a);

const app = express();
app.use(express.json());

// Request logger: method, path, status, duration — skips static asset noise.
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/')) return next();
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const color = res.statusCode >= 500 ? 31 : res.statusCode >= 400 ? 33 : 32;
    log(`\x1b[36m${req.method}\x1b[0m ${req.path} \x1b[${color}m${res.statusCode}\x1b[0m ${ms.toFixed(0)}ms`);
  });
  next();
});

app.use(express.static(resolve(__dirname, 'public')));

// --- helpers -------------------------------------------------------------

// Build the public Device object (config + cached runtime state).
function toDevice(cfg) {
  const { online, state } = tuya.cachedState(cfg);
  return {
    id: cfg.id,
    name: cfg.name || cfg.id,
    ip: cfg.ip || null,
    key: cfg.key || '',
    version: cfg.version || '3.3',
    type: cfg.type || 'rgb',
    online,
    state,
  };
}

async function findDevice(id) {
  const devices = await loadDevices();
  return devices.find((d) => d.id === id) || null;
}

// Wrap async route handlers so rejections become clean JSON errors.
const wrap = (fn) => (req, res) => fn(req, res).catch((err) => {
  const offline = /timed out|ECONN|EHOSTUNREACH|find|connect/i.test(err.message || '');
  logErr(`${req.method} ${req.path} — ${err.message}`);
  res.status(offline ? 503 : 500).json({ error: err.message || 'Internal error' });
});

// Run a normalized control action against a device config; returns fresh state.
async function applyAction(cfg, action, payload = {}) {
  switch (action) {
    case 'power': return tuya.setPower(cfg, payload.on);
    case 'brightness': return tuya.setBrightness(cfg, Number(payload.brightness));
    case 'temperature': return tuya.setTemperature(cfg, Number(payload.temperature));
    case 'color': return tuya.setColor(cfg, { h: Number(payload.h), s: Number(payload.s), v: Number(payload.v) });
    case 'raw': return tuya.setRaw(cfg, payload.dps || {});
    default: throw new Error(`Unknown action: ${action}`);
  }
}

// --- devices -------------------------------------------------------------

app.get('/api/devices', wrap(async (_req, res) => {
  const devices = await loadDevices();
  res.json({ devices: devices.map(toDevice) });
}));

app.post('/api/devices', wrap(async (req, res) => {
  const { id, name, ip, key, version, type } = req.body || {};
  if (!id) return res.status(400).json({ error: 'id is required' });
  const devices = await loadDevices();
  const idx = devices.findIndex((d) => d.id === id);
  const existing = idx === -1 ? null : devices[idx];
  // The key is optional: you can stage a discovered device now and add its key
  // later. Keyless devices show up but can't be controlled until keyed. On
  // edit/update-IP an omitted key preserves whatever was already stored.
  const finalKey = key || existing?.key || '';
  const entry = {
    id,
    name: name || existing?.name || id,
    ip: ip ?? existing?.ip ?? '',
    key: finalKey,
    version: version || existing?.version || '3.3',
    type: type || existing?.type || 'rgb',
  };
  if (idx === -1) { devices.push(entry); log(`+ device added: ${entry.name} (${entry.ip}, v${entry.version})`); }
  else { devices[idx] = entry; log(`~ device updated: ${entry.name} (${entry.ip}, v${entry.version})`); }
  await saveDevices(devices);
  tuya.forget(id); // drop any pooled client so the new config is picked up
  res.json({ device: toDevice(entry) });
}));

app.delete('/api/devices/:id', wrap(async (req, res) => {
  const devices = await loadDevices();
  const next = devices.filter((d) => d.id !== req.params.id);
  if (next.length === devices.length) return res.status(404).json({ error: 'device not found' });
  await saveDevices(next);
  tuya.forget(req.params.id);
  res.json({ ok: true });
}));

app.get('/api/devices/:id/state', wrap(async (req, res) => {
  const cfg = await findDevice(req.params.id);
  if (!cfg) return res.status(404).json({ error: 'device not found' });
  await tuya.refresh(cfg);
  res.json({ device: toDevice(cfg) });
}));

// --- control -------------------------------------------------------------

function controlRoute(action) {
  return wrap(async (req, res) => {
    const cfg = await findDevice(req.params.id);
    if (!cfg) return res.status(404).json({ error: 'device not found' });
    log(`→ ${cfg.name} [${cfg.ip}] ${action} ${JSON.stringify(req.body || {})}`);
    const state = await applyAction(cfg, action, req.body || {});
    log(`  ✓ ${cfg.name} now ${JSON.stringify(state)}`);
    res.json({ device: toDevice(cfg) });
  });
}

app.post('/api/devices/:id/power', controlRoute('power'));
app.post('/api/devices/:id/brightness', controlRoute('brightness'));
app.post('/api/devices/:id/temperature', controlRoute('temperature'));
app.post('/api/devices/:id/color', controlRoute('color'));
app.post('/api/devices/:id/raw', controlRoute('raw'));

// --- discovery -----------------------------------------------------------

app.get('/api/discover', wrap(async (_req, res) => {
  log('discovery: scanning UDP 6666/6667 for ~6s…');
  const found = await discover(6000);
  log(`discovery: found ${found.length} device(s)` +
    (found.length ? ' → ' + found.map((f) => `${f.ip}(v${f.version || '?'})`).join(', ') : ''));
  res.json({ found });
}));

// --- groups --------------------------------------------------------------

app.get('/api/groups', wrap(async (_req, res) => {
  res.json({ groups: await loadGroups() });
}));

app.post('/api/groups', wrap(async (req, res) => {
  const { id, name, deviceIds } = req.body || {};
  if (!name) return res.status(400).json({ error: 'name is required' });
  const groups = await loadGroups();
  // Reuse id if provided, else derive a stable-ish slug (no Date/random needed).
  const gid = id || `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${groups.length + 1}`;
  const entry = { id: gid, name, deviceIds: Array.isArray(deviceIds) ? deviceIds : [] };
  const idx = groups.findIndex((g) => g.id === gid);
  if (idx === -1) groups.push(entry); else groups[idx] = entry;
  await saveGroups(groups);
  res.json({ group: entry });
}));

app.delete('/api/groups/:id', wrap(async (req, res) => {
  const groups = await loadGroups();
  const next = groups.filter((g) => g.id !== req.params.id);
  if (next.length === groups.length) return res.status(404).json({ error: 'group not found' });
  await saveGroups(next);
  res.json({ ok: true });
}));

app.post('/api/groups/:id/command', wrap(async (req, res) => {
  const groups = await loadGroups();
  const group = groups.find((g) => g.id === req.params.id);
  if (!group) return res.status(404).json({ error: 'group not found' });
  const { action, payload } = req.body || {};
  const devices = await loadDevices();
  const targets = group.deviceIds
    .map((id) => devices.find((d) => d.id === id))
    .filter(Boolean);

  log(`⇉ group "${group.name}" ${action} → ${targets.length} device(s)`);
  // Fan out concurrently; report per-device success/failure.
  const results = await Promise.all(targets.map(async (cfg) => {
    try {
      await applyAction(cfg, action, payload || {});
      return { id: cfg.id, ok: true };
    } catch (err) {
      logErr(`  group "${group.name}": ${cfg.name} failed — ${err.message}`);
      return { id: cfg.id, ok: false, error: err.message };
    }
  }));
  const ok = results.filter((r) => r.ok).length;
  log(`  group "${group.name}": ${ok}/${targets.length} succeeded`);
  res.json({ results });
}));

// --- boot ----------------------------------------------------------------

app.listen(PORT, async () => {
  console.log(`\n\x1b[33m● tuya-light\x1b[0m backend on \x1b[36mhttp://localhost:${PORT}\x1b[0m`);
  try {
    const devices = await loadDevices();
    if (devices.length === 0) {
      log('no devices configured yet — open the dashboard and hit Discover, or run `npm run setup`');
    } else {
      log(`${devices.length} device(s) configured: ` +
        devices.map((d) => `${d.name}(${d.ip || 'no-ip'},v${d.version || '3.3'})`).join(', '));
    }
  } catch (err) {
    logErr(`could not read device config: ${err.message}`);
  }
});
