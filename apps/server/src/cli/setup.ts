#!/usr/bin/env node
// Interactive first-run configuration: explains how to obtain local keys and
// lets you enter devices, merging into any existing config/devices.json.

import { stdin as input, stdout as output } from 'node:process';
import readline from 'node:readline/promises';
import { DEVICE_TYPES, PROTOCOL_VERSIONS } from '@luminaire/core';
import type { DeviceConfig, DeviceType, ProtocolVersion } from '@luminaire/core';
import { FileStore } from '../file-store.js';
import { CONFIG_DIR, DATA_DIR } from '../paths.js';

const KEY_LENGTH = 16;
const store = new FileStore(CONFIG_DIR, DATA_DIR);
const rl = readline.createInterface({ input, output });

const WALKTHROUGH = `
============================================================
 Luminaire setup
============================================================

Controlling a Tuya device over the LAN needs, per device:
  1. the device id   (shown by \`npm run discover\`)
  2. the LOCAL KEY   (a per-device secret that is NOT on the network)

The local key only lives in the Tuya cloud. Get it once like this:

  1. Create a free account at https://iot.tuya.com (Tuya IoT Platform).
  2. Cloud -> Development -> Create Cloud Project (any name; pick the
     data-center region your Smart Life / Tuya app account uses).
     Enable the "IoT Core" and "Authorization" APIs for the project.
  3. In the project open Devices -> Link Tuya App Account and scan the QR
     code from the Smart Life / Tuya Smart app (Me -> scan).
  4. Extract the keys with the tuya-cli wizard:

         npx @tuyapi/cli wizard

     It asks for the project's Access ID / Access Secret (Cloud project ->
     Overview -> Authorization Key) and prints every linked device with
     its id, name, ip and "key" (the local key).

NOTE: re-pairing a device in the app ROTATES its local key. Re-run the
wizard and update the key here afterwards.

------------------------------------------------------------
`;

async function confirm(question: string, fallback: boolean): Promise<boolean> {
  const answer = (await rl.question(`${question} [${fallback ? 'Y/n' : 'y/N'}] `)).trim().toLowerCase();
  return answer ? answer === 'y' || answer === 'yes' : fallback;
}

interface AskOptions {
  required?: boolean;
  fallback?: string;
  choices?: readonly string[];
  check?: (value: string) => string | null;
}

async function ask(label: string, { required = false, fallback = '', choices, check }: AskOptions = {}): Promise<string> {
  const hint = fallback ? ` (${fallback})` : choices ? ` [${choices.join('/')}]` : '';
  for (;;) {
    const value = (await rl.question(`  ${label}${hint}: `)).trim() || fallback;
    if (required && !value) console.log('    ! required');
    else if (choices && value && !choices.includes(value)) console.log(`    ! must be one of: ${choices.join(', ')}`);
    else if (value && check?.(value)) console.log(`    ! ${check(value)}`);
    else return value;
  }
}

async function enterDevices(devices: DeviceConfig[]): Promise<void> {
  console.log('\nEnter devices (leave the id blank to finish).\n');
  for (;;) {
    const id = (await rl.question('Device id (blank to finish): ')).trim();
    if (!id) return;
    const index = devices.findIndex((d) => d.id === id);
    const previous = devices[index];
    if (previous && !(await confirm(`  "${previous.name}" already exists. Overwrite it?`, false))) {
      console.log('  Skipped.\n');
      continue;
    }
    const device: DeviceConfig = {
      id,
      name: await ask('name', { required: true, fallback: previous?.name }),
      ip: await ask('ip (blank to find it automatically)', { fallback: previous?.ip }),
      key: await ask('local key (blank to add later)', {
        fallback: previous?.key,
        check: (value) => (value.length === KEY_LENGTH ? null : `a local key is exactly ${KEY_LENGTH} characters`),
      }),
      version: (await ask('protocol version', { choices: PROTOCOL_VERSIONS, fallback: previous?.version ?? '3.3' })) as ProtocolVersion,
      type: (await ask('type', { choices: DEVICE_TYPES, fallback: previous?.type ?? 'rgb' })) as DeviceType,
    };
    if (index === -1) devices.push(device);
    else devices[index] = device;
    console.log(`  Saved "${device.name}".\n`);
  }
}

console.log(WALKTHROUGH);
try {
  const stored = await store.load<unknown>('devices', []);
  const devices = (Array.isArray(stored) ? stored : []) as DeviceConfig[];
  if (devices.length) console.log(`Current config has ${devices.length} device(s): ${devices.map((d) => d.name || d.id).join(', ')}`);
  if (await confirm('\nAdd or update devices now?', true)) {
    await enterDevices(devices);
    await store.save('devices', devices);
    console.log(`\nWrote ${devices.length} device(s) to ${store.fileFor('devices')}.`);
  }
  console.log('Next: `npm run build && npm start`, then open http://localhost:3000');
} catch (err) {
  console.error(`setup failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
} finally {
  rl.close();
}
