#!/usr/bin/env node
// Passive LAN discovery from the command line.
//
//   npm run discover          listen for 10 s and print what was heard
//   npm run discover -- -v    also log every datagram, decoded or not

import { discover, DISCOVERY_PORTS } from '../discovery.js';

const LISTEN_MS = 10_000;
const verbose = process.argv.includes('-v') || process.argv.includes('--verbose');
let packets = 0;

console.log(`Listening for Tuya broadcasts on UDP ${DISCOVERY_PORTS.join(', ')} for ${LISTEN_MS / 1000}s...`);

const devices = await discover({
  durationMs: LISTEN_MS,
  onPacket: ({ port, from, bytes, device, head }) => {
    packets++;
    if (verbose) console.log(`  [udp:${port}] ${from} ${bytes}B ${device ? `decoded -> ${device.id}` : `UNDECODED (first bytes: ${head})`}`);
  },
  onPortError: (port, error) => console.warn(`  (port ${port}: ${error.message})`),
});

if (devices.length === 0) {
  if (packets > 0) {
    console.log(`\nHeard ${packets} UDP packet(s) but decoded no Tuya beacon.`);
    console.log('Re-run with -v to see the raw packets.');
  } else {
    console.log('\nNo Tuya devices heard on the LAN (0 packets received).');
    console.log('Tips: be on the same subnet/Wi-Fi as the devices (not a guest or IoT VLAN),');
    console.log('power-cycle one so it re-broadcasts, allow incoming connections for node in');
    console.log('your firewall, and disable AP/client isolation on the router.');
  }
} else {
  const columns = ['id', 'ip', 'version', 'productKey'] as const;
  const rows = devices.map((d) => ({ id: d.id, ip: d.ip ?? '?', version: d.version ?? '?', productKey: d.productKey ?? '' }));
  const width = (c: (typeof columns)[number]): number => Math.max(c.length, ...rows.map((r) => r[c].length));
  const line = (cells: Record<(typeof columns)[number], string>): string => columns.map((c) => cells[c].padEnd(width(c))).join('  ');

  console.log(`\nFound ${devices.length} device(s):\n`);
  console.log(line({ id: 'ID', ip: 'IP', version: 'VERSION', productKey: 'PRODUCTKEY' }));
  console.log(columns.map((c) => '-'.repeat(width(c))).join('  '));
  for (const row of rows) console.log(line(row));
  console.log('\nNext: run `npm run setup` and paste each id + ip. You still need each');
  console.log("device's local key (a cloud secret); setup explains how to get it.");
}
process.exit(0);
