// Tiny JSON-file persistence for device config and groups.
// Devices live in config/devices.json, groups in config/groups.json.
// Both are created on first write; reads tolerate a missing file.

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = resolve(__dirname, '..', 'config');
const DEVICES_FILE = resolve(CONFIG_DIR, 'devices.json');
const GROUPS_FILE = resolve(CONFIG_DIR, 'groups.json');

async function readJson(file, fallback) {
  try {
    const raw = await readFile(file, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

async function writeJson(file, data) {
  await mkdir(CONFIG_DIR, { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

// --- Devices -------------------------------------------------------------
// Stored as an array of { id, name, ip, key, version, type }.

export async function loadDevices() {
  const data = await readJson(DEVICES_FILE, []);
  // Accept either an array or an { devices: [...] } / keyed-object shape.
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.devices)) return data.devices;
  if (data && typeof data === 'object') return Object.values(data);
  return [];
}

export async function saveDevices(devices) {
  await writeJson(DEVICES_FILE, devices);
}

// --- Groups --------------------------------------------------------------
// Stored as an array of { id, name, deviceIds: [] }.

export async function loadGroups() {
  const data = await readJson(GROUPS_FILE, []);
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.groups)) return data.groups;
  return [];
}

export async function saveGroups(groups) {
  await writeJson(GROUPS_FILE, groups);
}

export { CONFIG_DIR, DEVICES_FILE, GROUPS_FILE };
