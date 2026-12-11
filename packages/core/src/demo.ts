// A simulated home for the demo: used by `npm run demo` on the server and by
// the hosted, backend-free build in the browser.

import { hsvToTuya } from './color.js';
import { Luminaire } from './luminaire.js';
import type { SimSpec } from './sim.js';
import { simDriverFactory } from './sim.js';
import { MemoryStore } from './store.js';
import type { DeviceConfig, DiscoveredDevice, Group, Schedule } from './types.js';

const device = (id: string, name: string, type: DeviceConfig['type'], host: number): DeviceConfig => ({
  id,
  name,
  ip: `192.168.1.${host}`,
  key: 'demo',
  version: type === 'plug' ? '3.4' : '3.5',
  type,
});

const DEVICES: DeviceConfig[] = [
  device('demo-sofa', 'Sofa lamp', 'rgb', 41),
  device('demo-shelf', 'Bookshelf', 'rgb', 42),
  device('demo-tv', 'TV backlight', 'rgb', 43),
  device('demo-bed', 'Bedside', 'rgb', 44),
  device('demo-ceiling', 'Bedroom ceiling', 'white', 45),
  device('demo-desk', 'Desk lamp', 'rgb', 46),
  device('demo-coffee', 'Coffee machine', 'plug', 51),
  device('demo-media', 'Media centre', 'plug', 52),
  device('demo-strip', 'Desk power strip', 'plug', 53),
];

const SPECS: Record<string, SimSpec> = {
  'demo-sofa': { dps: { '21': 'colour', '24': hsvToTuya({ h: 24, s: 88, v: 85 }) } },
  'demo-shelf': { dps: { '21': 'colour', '24': hsvToTuya({ h: 338, s: 70, v: 70 }) } },
  'demo-tv': { dps: { '21': 'colour', '24': hsvToTuya({ h: 255, s: 80, v: 45 }) } },
  'demo-bed': { dps: { '20': false, '22': 300, '23': 100 } },
  'demo-ceiling': { dps: { '20': false } },
  'demo-desk': { dps: { '22': 900, '23': 700 } },
  'demo-coffee': { dps: { '1': false }, loadWatts: 1150 },
  'demo-media': { loadWatts: 142 },
  'demo-strip': { dps: { '1': true, '2': true, '3': false, '9': 0, '10': 0, '11': 0 }, loadWatts: 96 },
};

const GROUPS: Group[] = [
  { id: 'grp-living', name: 'Living room', deviceIds: ['demo-sofa', 'demo-shelf', 'demo-tv', 'demo-media'] },
  { id: 'grp-bedroom', name: 'Bedroom', deviceIds: ['demo-bed', 'demo-ceiling'] },
  { id: 'grp-office', name: 'Office', deviceIds: ['demo-desk', 'demo-strip'] },
];

const everyDay = [0, 1, 2, 3, 4, 5, 6];
const SCHEDULES: Schedule[] = [
  {
    id: 'sch-wake',
    name: 'Wake up',
    enabled: true,
    trigger: { type: 'time', time: '07:00' },
    days: [1, 2, 3, 4, 5],
    action: { type: 'effect', kind: 'sunrise', targets: ['group:grp-bedroom'], speed: 50, durationMin: 20 },
    lastRunAt: null,
  },
  {
    id: 'sch-dusk',
    name: 'Evening glow',
    enabled: true,
    trigger: { type: 'sun', event: 'sunset', offsetMin: -15 },
    days: everyDay,
    action: { type: 'preset', presetId: 'sunset', targets: ['group:grp-living'] },
    lastRunAt: null,
  },
  {
    id: 'sch-coffee',
    name: 'Coffee off',
    enabled: true,
    trigger: { type: 'time', time: '10:30' },
    days: everyDay,
    action: { type: 'power', targets: ['demo-coffee'], on: false },
    lastRunAt: null,
  },
];

const DISCOVERABLE: DiscoveredDevice[] = [
  { id: 'demo-hall', ip: '192.168.1.61', version: '3.5', productKey: 'keydemohall0001' },
  { id: 'demo-fan', ip: '192.168.1.62', version: '3.4', productKey: 'keydemofan00001' },
  { id: 'demo-sofa', ip: '192.168.1.41', version: '3.5', productKey: 'keydemosofa0001' },
];

const HOUR_MS = 3_600_000;

/** Typical watts per hour of day for each plug, used to fabricate a week of history. */
function seedHistory(now: number): Record<string, Record<string, number>> {
  const profiles: Record<string, (hour: number) => number> = {
    'demo-coffee': (h) => (h === 7 || h === 8 ? 420 : h === 15 ? 180 : 2),
    'demo-media': (h) => (h >= 19 && h <= 23 ? 138 : h >= 12 && h <= 14 ? 60 : 9),
    'demo-strip': (h) => (h >= 9 && h <= 18 ? 88 : 6),
  };
  const buckets: Record<string, Record<string, number>> = {};
  const currentHour = Math.floor(now / HOUR_MS) * HOUR_MS;
  for (const [id, profile] of Object.entries(profiles)) {
    const hours: Record<string, number> = {};
    for (let i = 1; i <= 24 * 7; i++) {
      const start = currentHour - i * HOUR_MS;
      // Deterministic wobble so the chart is not perfectly regular.
      const wobble = 0.85 + 0.3 * Math.abs(Math.sin(start / HOUR_MS + id.length));
      hours[String(start)] = Math.round(profile(new Date(start).getHours()) * wobble * 10) / 10;
    }
    buckets[id] = hours;
  }
  return buckets;
}

/** Build a Luminaire instance running entirely on simulated devices. */
export async function createDemo(options: { log?: (message: string) => void } = {}): Promise<Luminaire> {
  const store = new MemoryStore({
    devices: DEVICES,
    groups: GROUPS,
    schedules: SCHEDULES,
    // Buenos Aires, so sunrise and sunset schedules have something to work with.
    settings: { latitude: -34.6, longitude: -58.38, tariff: 0.15, currency: '$' },
  });
  const app = await Luminaire.create({
    store,
    driverFactory: simDriverFactory(SPECS),
    discover: async () => {
      await new Promise((resolve) => setTimeout(resolve, 1800));
      return DISCOVERABLE;
    },
    demo: true,
    hub: { pollMs: 3000 },
    log: options.log,
  });
  app.seedEnergy(seedHistory(Date.now()));
  return app;
}
