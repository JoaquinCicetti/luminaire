// A simulated Tuya device speaking the same raw data points as real hardware,
// so the demo exercises the real profiles, hub, effects and energy code.

import { hsvToTuya } from './color.js';
import type { DeviceDriver, DriverFactory } from './driver.js';
import type { DeviceConfig, Dps } from './types.js';

export interface SimSpec {
  /** Initial data points; defaults depend on the device type. */
  dps?: Dps;
  /** Plug only: draw in watts with every outlet on. */
  loadWatts?: number;
}

export interface SimOptions {
  /** Artificial network delay range in ms. */
  latency?: [number, number];
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function defaultDps(config: DeviceConfig): Dps {
  switch (config.type) {
    case 'rgb':
      return { '20': true, '21': 'white', '22': 700, '23': 250, '24': hsvToTuya({ h: 30, s: 80, v: 100 }), '26': 0 };
    case 'white':
      return { '20': true, '22': 600, '23': 400 };
    case 'plug':
      return { '1': true, '9': 0, '18': 0, '19': 0, '20': 2200 };
  }
}

export class SimDriver implements DeviceDriver {
  private dps: Dps;
  private connected = false;
  private readonly dpsListeners: ((dps: Dps) => void)[] = [];
  private readonly loadWatts: number;
  private countdownTimer: ReturnType<typeof setTimeout> | null = null;
  private countdownEndsAt = 0;

  constructor(
    private readonly config: DeviceConfig,
    spec: SimSpec = {},
    private readonly latency: [number, number] = [25, 90],
  ) {
    this.dps = { ...defaultDps(config), ...spec.dps };
    this.loadWatts = spec.loadWatts ?? 60;
  }

  private delay(): Promise<void> {
    const [min, max] = this.latency;
    return max <= 0 ? Promise.resolve() : sleep(min + Math.random() * (max - min));
  }

  /** Recompute the meter readings from which outlets are on. */
  private meter(): void {
    if (this.config.type !== 'plug') return;
    const outlets = Object.keys(this.dps).filter((k) => Number(k) <= 8 && typeof this.dps[k] === 'boolean');
    const share = outlets.filter((k) => this.dps[k] === true).length / Math.max(1, outlets.length);
    // A slow drift plus jitter, so the live chart looks like a real appliance.
    const drift = 1 + 0.08 * Math.sin(Date.now() / 47_000 + this.loadWatts) + (Math.random() - 0.5) * 0.04;
    const watts = share * this.loadWatts * drift;
    const volts = 220 + Math.sin(Date.now() / 91_000) * 1.8;
    this.dps['19'] = Math.round(watts * 10);
    this.dps['20'] = Math.round(volts * 10);
    this.dps['18'] = Math.round((watts / volts) * 1000);
    if (this.countdownEndsAt) this.dps['9'] = Math.max(0, Math.round((this.countdownEndsAt - Date.now()) / 1000));
  }

  private startCountdown(seconds: number): void {
    if (this.countdownTimer) clearTimeout(this.countdownTimer);
    this.countdownTimer = null;
    this.countdownEndsAt = 0;
    if (seconds <= 0) return;
    this.countdownEndsAt = Date.now() + seconds * 1000;
    this.countdownTimer = setTimeout(() => {
      // Like the hardware: when the countdown ends the switch flips.
      this.countdownEndsAt = 0;
      this.dps['1'] = !(this.dps['1'] === true);
      this.dps['9'] = 0;
      this.meter();
      this.push({ '1': this.dps['1']!, '9': 0, '18': this.dps['18']!, '19': this.dps['19']! });
    }, seconds * 1000);
  }

  private push(dps: Dps): void {
    if (!this.connected) return;
    for (const listener of this.dpsListeners) listener(dps);
  }

  async connect(): Promise<void> {
    await this.delay();
    this.connected = true;
  }

  disconnect(): void {
    this.connected = false;
  }

  async get(): Promise<Dps> {
    await this.delay();
    if (!this.connected) throw new Error('not connected');
    this.meter();
    return { ...this.dps };
  }

  async set(dps: Dps): Promise<void> {
    await this.delay();
    if (!this.connected) throw new Error('not connected');
    Object.assign(this.dps, dps);
    if (this.config.type === 'plug' && typeof dps['9'] === 'number') this.startCountdown(dps['9']);
    this.meter();
  }

  onDps(listener: (dps: Dps) => void): void {
    this.dpsListeners.push(listener);
  }

  onDisconnect(): void {
    // The simulator never drops its connection.
  }
}

/** Driver factory for a fully simulated home. */
export function simDriverFactory(specs: Record<string, SimSpec> = {}, options: SimOptions = {}): DriverFactory {
  return (config) => new SimDriver(config, specs[config.id], options.latency);
}
