import type { DeviceConfig, Dps } from './types.js';

/**
 * Transport to one physical (or simulated) device. Implementations only move
 * raw data points; all interpretation happens in the profiles.
 */
export interface DeviceDriver {
  connect(): Promise<void>;
  disconnect(): void;
  /** Read every data point the device reports. */
  get(): Promise<Dps>;
  /** Write one or more data points in a single frame. */
  set(dps: Dps): Promise<void>;
  /** Called for unsolicited updates pushed by the device. */
  onDps(listener: (dps: Dps) => void): void;
  /** Called when the connection drops. */
  onDisconnect(listener: () => void): void;
}

export type DriverFactory = (config: DeviceConfig) => DeviceDriver;
