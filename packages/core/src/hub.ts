// The hub owns one driver per configured device. It keeps connections alive in
// the background, serializes commands per device, and caches the last known
// data points so reads never have to wait on the network.

import type { DeviceDriver, DriverFactory } from './driver.js';
import { AppError, DeviceOfflineError, NoKeyError, NotFoundError, errorMessage } from './errors.js';
import { encodeCommand, parseState, suggestType } from './profiles.js';
import type { Command, DeviceConfig, DeviceState, DeviceType, Dps } from './types.js';

export interface HubOptions {
  /** How often online devices are polled and offline ones retried. */
  pollMs?: number;
  /** Per-operation network timeout. */
  timeoutMs?: number;
  /** Longest wait between reconnect attempts. */
  maxBackoffMs?: number;
}

export interface HubDevice {
  config: DeviceConfig;
  online: boolean;
  error: string | null;
  state: DeviceState | null;
  suggestedType: DeviceType | null;
}

interface Entry {
  config: DeviceConfig;
  driver: DeviceDriver;
  dps: Dps | null;
  online: boolean;
  error: string | null;
  /** Tail of this device's command queue. */
  queue: Promise<unknown>;
  pending: number;
  failures: number;
  nextAttemptAt: number;
  /** Serialized view last sent to listeners, to suppress no-op notifications. */
  lastEmitted: string;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const sameTransport = (a: DeviceConfig, b: DeviceConfig): boolean => a.ip === b.ip && a.key === b.key && a.version === b.version && a.type === b.type;

export class Hub {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<(id: string) => void>();
  private readonly pollMs: number;
  private readonly timeoutMs: number;
  private readonly maxBackoffMs: number;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly createDriver: DriverFactory,
    options: HubOptions = {},
  ) {
    this.pollMs = options.pollMs ?? 5000;
    this.timeoutMs = options.timeoutMs ?? 6000;
    this.maxBackoffMs = options.maxBackoffMs ?? 60_000;
  }

  /** Replace the configured device set, reusing connections that did not change. */
  setDevices(configs: DeviceConfig[]): void {
    const wanted = new Set(configs.map((c) => c.id));
    for (const [id, entry] of this.entries) {
      if (!wanted.has(id)) {
        entry.driver.disconnect();
        this.entries.delete(id);
      }
    }
    for (const config of configs) {
      const existing = this.entries.get(config.id);
      if (existing && sameTransport(existing.config, config)) {
        existing.config = config;
        this.emit(existing);
        continue;
      }
      existing?.driver.disconnect();
      const entry = this.createEntry(config);
      this.entries.set(config.id, entry);
      if (this.timer) void this.poll(entry);
    }
  }

  private createEntry(config: DeviceConfig): Entry {
    const entry: Entry = {
      config,
      driver: this.createDriver(config),
      dps: null,
      online: false,
      error: null,
      queue: Promise.resolve(),
      pending: 0,
      failures: 0,
      nextAttemptAt: 0,
      lastEmitted: '',
    };
    entry.driver.onDps((dps) => {
      entry.dps = { ...entry.dps, ...dps };
      this.emit(entry);
    });
    entry.driver.onDisconnect(() => {
      if (!entry.online) return;
      entry.online = false;
      entry.error = 'Connection lost';
      this.emit(entry);
    });
    return entry;
  }

  /** Subscribe to state changes; the listener receives the device id. */
  onChange(listener: (id: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(entry: Entry): void {
    const serialized = JSON.stringify([entry.config.name, entry.config.type, entry.online, entry.error, entry.dps]);
    if (serialized === entry.lastEmitted) return;
    entry.lastEmitted = serialized;
    for (const listener of this.listeners) listener(entry.config.id);
  }

  private view(entry: Entry): HubDevice {
    const suggested = suggestType(entry.dps);
    return {
      config: entry.config,
      online: entry.online,
      error: entry.online ? null : entry.error,
      state: parseState(entry.config.type, entry.dps),
      suggestedType: suggested && suggested !== entry.config.type ? suggested : null,
    };
  }

  list(): HubDevice[] {
    return [...this.entries.values()].map((e) => this.view(e));
  }

  get(id: string): HubDevice {
    return this.view(this.entry(id));
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  private entry(id: string): Entry {
    const entry = this.entries.get(id);
    if (!entry) throw new NotFoundError('Device');
    return entry;
  }

  /** Run a task after everything already queued for this device. */
  private enqueue<T>(entry: Entry, task: () => Promise<T>): Promise<T> {
    entry.pending++;
    const run = entry.queue.then(task, task);
    entry.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run.finally(() => {
      entry.pending--;
    });
  }

  private async ensureConnected(entry: Entry): Promise<void> {
    if (!entry.config.key) throw new NoKeyError();
    if (entry.online) return;
    await withTimeout(entry.driver.connect(), this.timeoutMs, 'connect');
    const dps = await withTimeout(entry.driver.get(), this.timeoutMs, 'read');
    entry.dps = { ...entry.dps, ...dps };
    entry.online = true;
    entry.error = null;
    entry.failures = 0;
  }

  private markOffline(entry: Entry, err: unknown): void {
    entry.driver.disconnect();
    entry.online = false;
    entry.error = errorMessage(err);
    entry.failures++;
    entry.nextAttemptAt = Date.now() + Math.min(this.maxBackoffMs, this.pollMs * 2 ** Math.min(entry.failures, 6));
    this.emit(entry);
  }

  /** Network work with uniform failure handling. */
  private transact<T>(entry: Entry, work: () => Promise<T>): Promise<T> {
    return this.enqueue(entry, async () => {
      // The device may have been removed or reconfigured while this waited.
      if (this.entries.get(entry.config.id) !== entry) throw new NotFoundError('Device');
      try {
        await this.ensureConnected(entry);
        return await work();
      } catch (err) {
        if (err instanceof AppError) {
          // A configuration problem (missing or malformed key), not a network
          // one: report it, but there is no connection to tear down.
          if (!entry.online) {
            entry.error = err.message;
            this.emit(entry);
          }
          throw err;
        }
        this.markOffline(entry, err);
        throw new DeviceOfflineError(`${entry.config.name} is not responding (${errorMessage(err)})`);
      }
    });
  }

  /** Send a normalized command. Resolves once the device accepted the write. */
  async command(id: string, cmd: Command): Promise<void> {
    const entry = this.entry(id);
    await this.transact(entry, async () => {
      // Encode inside the queue so toggles and relative changes see fresh state.
      const dps = encodeCommand(entry.config.type, entry.dps, cmd);
      await withTimeout(entry.driver.set(dps), this.timeoutMs, 'write');
      entry.dps = { ...entry.dps, ...dps };
      this.emit(entry);
    });
  }

  /** Force a live read. */
  async refresh(id: string): Promise<void> {
    const entry = this.entry(id);
    await this.transact(entry, async () => {
      const dps = await withTimeout(entry.driver.get(), this.timeoutMs, 'read');
      entry.dps = { ...entry.dps, ...dps };
      this.emit(entry);
    });
  }

  private async poll(entry: Entry): Promise<void> {
    if (!entry.config.key || entry.pending > 0) return;
    if (!entry.online && Date.now() < entry.nextAttemptAt) return;
    try {
      await this.refresh(entry.config.id);
    } catch {
      // Already recorded on the entry; the next tick retries with backoff.
    }
  }

  /** Begin background polling and reconnects. */
  start(): void {
    if (this.timer) return;
    for (const entry of this.entries.values()) void this.poll(entry);
    this.timer = setInterval(() => {
      for (const entry of this.entries.values()) void this.poll(entry);
    }, this.pollMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    for (const entry of this.entries.values()) entry.driver.disconnect();
  }
}
