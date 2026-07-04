#!/usr/bin/env node
/**
 * setup.js — interactive first-run configuration for tuya-light.
 *
 * Walks you through extracting per-device local keys from the Tuya IoT cloud,
 * scaffolds config/devices.json from the example, and lets you enter devices
 * interactively (merging into any existing config).
 *
 * Uses only Node built-ins — safe to run before `npm install` finishes.
 *
 * Run:  npm run setup   (or: node scripts/setup.js)
 */

import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CONFIG_DIR = path.join(ROOT, 'config');
const DEVICES_FILE = path.join(CONFIG_DIR, 'devices.json');
const DEVICES_EXAMPLE = path.join(CONFIG_DIR, 'devices.example.json');

const VALID_TYPES = ['rgb', 'white'];
const VALID_VERSIONS = ['3.1', '3.2', '3.3', '3.4', '3.5'];

const rl = readline.createInterface({ input, output });

function printWalkthrough() {
  console.log(`
============================================================
 tuya-light setup
============================================================

Controlling Tuya devices over the LAN needs two things per device:
  1. the device id      (visible via \`npm run discover\`)
  2. the LOCAL KEY       (a per-device secret — NOT on the network)

The local key only lives in the Tuya cloud. Get it once like this:

  1. Create a free account at https://iot.tuya.com  (Tuya IoT Platform).
  2. Cloud -> Development -> Create Cloud Project (any name; pick your
     data-center region — the same region as your Smart Life / Tuya app).
     Enable the "IoT Core" and "Authorization" (Device Status Notification)
     APIs for the project.
  3. In the project, open "Devices" -> "Link Tuya App Account" and scan the
     QR code from the Smart Life / Tuya Smart app (Me -> scan). This links all
     the devices already paired in your phone app to the cloud project.
  4. Extract the keys with the tuya-cli wizard (package: @tuyapi/cli):

         npx @tuyapi/cli wizard

     It asks for your project's Access ID / Access Secret (Cloud project ->
     Overview -> Authorization Key) and the app account region, then prints
     every linked device with its id, name, ip and "key" (the local key).
     (You can also install it globally: npm i -g @tuyapi/cli, then: tuya-cli wizard)

NOTE: re-pairing a device in the app ROTATES its local key — you must re-run
the wizard and update config/devices.json afterwards.

------------------------------------------------------------
`);
}

/** Load devices.json (array). Returns [] if missing/empty. */
function loadDevices() {
  if (!fs.existsSync(DEVICES_FILE)) return [];
  const raw = fs.readFileSync(DEVICES_FILE, 'utf8').trim();
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) return parsed;
  // Tolerate an object-keyed shape { id: {...} } -> flatten to array.
  if (parsed && typeof parsed === 'object') {
    return Object.entries(parsed).map(([id, d]) => ({ id, ...d }));
  }
  return [];
}

function saveDevices(devices) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(DEVICES_FILE, JSON.stringify(devices, null, 2) + '\n', 'utf8');
}

async function confirm(question, def = false) {
  const hint = def ? 'Y/n' : 'y/N';
  const ans = (await rl.question(`${question} [${hint}] `)).trim().toLowerCase();
  if (!ans) return def;
  return ans === 'y' || ans === 'yes';
}

async function ask(label, { required = false, def = '', choices = null } = {}) {
  const suffix = def ? ` (${def})` : choices ? ` [${choices.join('/')}]` : '';
  for (;;) {
    const ans = (await rl.question(`  ${label}${suffix}: `)).trim();
    const val = ans || def;
    if (required && !val) {
      console.log('    ! required — please enter a value.');
      continue;
    }
    if (choices && val && !choices.includes(val)) {
      console.log(`    ! must be one of: ${choices.join(', ')}`);
      continue;
    }
    return val;
  }
}

async function scaffoldFromExample() {
  if (fs.existsSync(DEVICES_FILE)) return;
  if (!fs.existsSync(DEVICES_EXAMPLE)) {
    // No example on disk — start from an empty array.
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    return;
  }
  const yes = await confirm(
    'No config/devices.json yet. Scaffold one from devices.example.json?',
    true
  );
  if (yes) {
    fs.mkdirSync(CONFIG_DIR, { recursive: true });
    fs.copyFileSync(DEVICES_EXAMPLE, DEVICES_FILE);
    console.log(
      'Wrote config/devices.json from the example (placeholder devices — edit or replace below).'
    );
  }
}

async function enterDevices(devices) {
  console.log('\nEnter devices (blank id when prompted for a new device to finish).\n');

  for (;;) {
    const id = (await rl.question('New device id (blank to finish): ')).trim();
    if (!id) break;

    const existingIdx = devices.findIndex((d) => d.id === id);
    if (existingIdx !== -1) {
      const overwrite = await confirm(
        `  Device "${id}" (${devices[existingIdx].name || 'unnamed'}) already exists. Overwrite it?`,
        false
      );
      if (!overwrite) {
        console.log('  Skipped.\n');
        continue;
      }
    }

    const prev = existingIdx !== -1 ? devices[existingIdx] : {};
    const name = await ask('name', { required: true, def: prev.name || '' });
    const ip = await ask('ip', { def: prev.ip || '' });
    const key = await ask('local key', { required: true, def: prev.key || '' });
    const version = await ask('protocol version', {
      choices: VALID_VERSIONS,
      def: prev.version || '3.3',
    });
    const type = await ask('type', { choices: VALID_TYPES, def: prev.type || 'rgb' });

    const device = { id, name, ip, key, version: version || '3.3', type: type || 'rgb' };

    if (existingIdx !== -1) devices[existingIdx] = device;
    else devices.push(device);

    console.log(`  Saved "${name}" (${id}).\n`);
  }

  return devices;
}

async function main() {
  printWalkthrough();

  await scaffoldFromExample();

  let devices;
  try {
    devices = loadDevices();
  } catch (err) {
    console.error(`Could not parse config/devices.json: ${err.message}`);
    console.error('Fix or remove the file and re-run `npm run setup`.');
    rl.close();
    process.exit(1);
  }

  if (devices.length) {
    console.log(`Current config has ${devices.length} device(s): ` +
      devices.map((d) => `${d.name || '?'} (${d.id})`).join(', '));
  }

  const add = await confirm('\nAdd or update devices now?', true);
  if (add) {
    devices = await enterDevices(devices);
  }

  // Drop obvious placeholder rows from the example so they don't linger.
  const cleaned = devices.filter((d) => d.id && !String(d.id).includes('REPLACE'));
  if (cleaned.length !== devices.length) {
    console.log(`Removed ${devices.length - cleaned.length} placeholder device(s) from the example.`);
  }

  saveDevices(cleaned);
  console.log(`\nWrote ${cleaned.length} device(s) to config/devices.json.`);
  console.log('Next: `npm start`, then open http://localhost:3000');

  rl.close();
}

main().catch((err) => {
  console.error('setup failed:', err);
  try { rl.close(); } catch {}
  process.exit(1);
});
