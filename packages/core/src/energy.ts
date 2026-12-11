// Energy accounting for metering plugs: integrates power samples into hourly
// watt-hour buckets and keeps a short live series for the dashboard.

import type { Store } from './store.js';
import type { Device, EnergyReport, Settings } from './types.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** Samples further apart than this are not joined (device was offline). */
const MAX_GAP_MS = 120_000;
const LIVE_STEP_MS = 9_000;
const LIVE_POINTS = 180;
const RETENTION_MS = 35 * DAY_MS;
const STORE_KEY = 'energy';

/** deviceId -> hour start (epoch ms, as a string key) -> watt-hours. */
type Buckets = Record<string, Record<string, number>>;

const hourStart = (t: number): number => Math.floor(t / HOUR_MS) * HOUR_MS;
const localMidnight = (t: number): number => {
  const d = new Date(t);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

export class EnergyTracker {
  private buckets: Buckets = {};
  private readonly last = new Map<string, { t: number; watts: number }>();
  private live: { t: number; watts: number }[] = [];
  private dirty = false;

  constructor(private readonly store: Store) {}

  async load(): Promise<void> {
    this.buckets = await this.store.load<Buckets>(STORE_KEY, {});
  }

  /** Persist if anything changed since the last flush. */
  async flush(): Promise<void> {
    if (!this.dirty) return;
    this.dirty = false;
    const cutoff = Date.now() - RETENTION_MS;
    for (const hours of Object.values(this.buckets)) {
      for (const key of Object.keys(hours)) if (Number(key) < cutoff) delete hours[key];
    }
    await this.store.save(STORE_KEY, this.buckets);
  }

  /** Feed one power reading. Pass null when the device went offline. */
  record(deviceId: string, watts: number | null, t = Date.now()): void {
    const prev = this.last.get(deviceId);
    if (watts == null) {
      this.last.delete(deviceId);
      return;
    }
    if (prev && t > prev.t && t - prev.t <= MAX_GAP_MS) {
      const wh = (((prev.watts + watts) / 2) * (t - prev.t)) / HOUR_MS;
      const hours = (this.buckets[deviceId] ??= {});
      const key = String(hourStart(t));
      hours[key] = (hours[key] ?? 0) + wh;
      this.dirty = true;
    }
    this.last.set(deviceId, { t, watts });
  }

  /** Add a point to the live series; call once after recording every device. */
  sampleLive(t = Date.now()): void {
    const lastLive = this.live[this.live.length - 1];
    if (lastLive && t - lastLive.t < LIVE_STEP_MS) return;
    let total = 0;
    for (const sample of this.last.values()) total += sample.watts;
    this.live.push({ t, watts: Math.round(total * 10) / 10 });
    if (this.live.length > LIVE_POINTS) this.live.shift();
  }

  forget(deviceId: string): void {
    this.last.delete(deviceId);
    if (this.buckets[deviceId]) {
      delete this.buckets[deviceId];
      this.dirty = true;
    }
  }

  /** Replace stored history (used to seed the demo). */
  seed(buckets: Buckets): void {
    this.buckets = buckets;
  }

  private sum(deviceIds: string[], from: number, to: number): number {
    let wh = 0;
    for (const id of deviceIds) {
      for (const [key, value] of Object.entries(this.buckets[id] ?? {})) {
        const t = Number(key);
        if (t >= from && t < to) wh += value;
      }
    }
    return Math.round(wh * 10) / 10;
  }

  report(devices: Device[], settings: Settings, now = Date.now()): EnergyReport {
    const plugs = devices.filter((d) => d.type === 'plug');
    const ids = plugs.map((d) => d.id);
    const today = localMidnight(now);
    const weekStart = localMidnight(today - 6 * DAY_MS + HOUR_MS);
    const currentHour = hourStart(now);

    const hourly = Array.from({ length: 24 }, (_, i) => {
      const start = currentHour - (23 - i) * HOUR_MS;
      return { start, wh: this.sum(ids, start, start + HOUR_MS) };
    });
    const daily = Array.from({ length: 7 }, (_, i) => {
      // Step through local midnights so daylight-saving days keep their real length.
      const start = localMidnight(today - (6 - i) * DAY_MS + HOUR_MS);
      const end = localMidnight(start + DAY_MS + HOUR_MS);
      return { start, wh: this.sum(ids, start, end) };
    });
    const end = now + HOUR_MS;

    return {
      devices: plugs.map((d) => ({
        id: d.id,
        name: d.name,
        online: d.online,
        watts: d.online && d.state?.kind === 'plug' ? d.state.power : null,
        todayKwh: this.sum([d.id], today, end) / 1000,
        weekKwh: this.sum([d.id], weekStart, end) / 1000,
      })),
      hourly,
      daily,
      live: [...this.live],
      totalWatts: plugs.reduce((total, d) => total + (d.online && d.state?.kind === 'plug' ? (d.state.power ?? 0) : 0), 0),
      todayKwh: this.sum(ids, today, end) / 1000,
      weekKwh: this.sum(ids, weekStart, end) / 1000,
      tariff: settings.tariff,
      currency: settings.currency,
    };
  }
}
