// Real hardware transport: one tuyapi socket per device.

import { AppError } from '@luminaire/core';
import type { DeviceConfig, DeviceDriver, Dps } from '@luminaire/core';
import TuyAPI from 'tuyapi';

const KEY_LENGTH = 16;
const FIND_TIMEOUT_S = 5;

export class TuyaDriver implements DeviceDriver {
  private api: TuyAPI | null = null;
  private readonly dpsListeners: ((dps: Dps) => void)[] = [];
  private readonly disconnectListeners: (() => void)[] = [];

  constructor(private readonly config: DeviceConfig) {}

  private client(): TuyAPI {
    if (this.api) return this.api;
    if (this.config.key.length !== KEY_LENGTH) {
      throw new AppError(`The local key must be exactly ${KEY_LENGTH} characters (this one has ${this.config.key.length})`, 409, 'bad_key');
    }
    const api = new TuyAPI({
      id: this.config.id,
      key: this.config.key,
      ip: this.config.ip || undefined,
      version: this.config.version,
      issueGetOnConnect: false,
      // Metering plugs only report power, current and voltage when asked.
      issueRefreshOnPing: this.config.type === 'plug',
    });
    const absorb = (payload: unknown): void => {
      const dps = (payload as { dps?: Dps } | null)?.dps;
      if (dps && typeof dps === 'object') for (const listener of this.dpsListeners) listener(dps);
    };
    api.on('data', absorb);
    api.on('dp-refresh', absorb);
    api.on('disconnected', () => {
      for (const listener of this.disconnectListeners) listener();
    });
    // tuyapi reports response timeouts here as well as on the pending promise;
    // without a listener Node would treat the event as an uncaught exception.
    api.on('error', () => undefined);
    this.api = api;
    return api;
  }

  async connect(): Promise<void> {
    const api = this.client();
    if (api.isConnected()) return;
    // No address on file: wait for the device's next broadcast to learn it.
    if (!this.config.ip) await api.find({ timeout: FIND_TIMEOUT_S });
    await api.connect();
  }

  disconnect(): void {
    try {
      this.api?.disconnect();
    } catch {
      // Socket already gone.
    }
  }

  async get(): Promise<Dps> {
    const data = await this.client().get({ schema: true });
    if (!data || typeof data !== 'object' || !data.dps) throw new Error(`unexpected reply: ${String(data)}`);
    return data.dps as Dps;
  }

  async set(dps: Dps): Promise<void> {
    // tuyapi's bundled typings have no null in their value type.
    await this.client().set({ multiple: true, data: dps as Record<string, boolean | number | string> });
  }

  onDps(listener: (dps: Dps) => void): void {
    this.dpsListeners.push(listener);
  }

  onDisconnect(listener: () => void): void {
    this.disconnectListeners.push(listener);
  }
}
