// Shared domain types. Everything here is plain data so it can cross the
// HTTP boundary unchanged and be used by both the server and the browser.

/** Raw Tuya data points, keyed by DP index. */
export type Dps = Record<string, boolean | number | string | null>;

export type DeviceType = 'rgb' | 'white' | 'plug';
export type ProtocolVersion = '3.1' | '3.2' | '3.3' | '3.4' | '3.5';
export const PROTOCOL_VERSIONS: ProtocolVersion[] = ['3.1', '3.2', '3.3', '3.4', '3.5'];
export const DEVICE_TYPES: DeviceType[] = ['rgb', 'white', 'plug'];

/** What is persisted per device. `key` is a secret and never leaves the server. */
export interface DeviceConfig {
  id: string;
  name: string;
  ip: string;
  key: string;
  version: ProtocolVersion;
  type: DeviceType;
}

/** Normalized hue 0-360, saturation and value 0-100. */
export interface Hsv {
  h: number;
  s: number;
  v: number;
}

export interface LightState {
  kind: 'light';
  on: boolean;
  mode: 'white' | 'colour' | 'other';
  /** 0-100. In colour mode this mirrors the colour's value channel. */
  brightness: number;
  /** 0 = warmest, 100 = coolest. */
  temperature: number;
  color: Hsv | null;
}

export interface PlugState {
  kind: 'plug';
  /** True when any outlet is on. */
  on: boolean;
  outlets: boolean[];
  /** Seconds left on the hardware countdown, when the plug reports one. */
  countdown: number | null;
  /** Watts, volts and milliamps; null on plugs without metering. */
  power: number | null;
  voltage: number | null;
  current: number | null;
}

export type DeviceState = LightState | PlugState;

/** The device as the API exposes it: config without the key, plus live state. */
export interface Device {
  id: string;
  name: string;
  ip: string;
  version: ProtocolVersion;
  type: DeviceType;
  hasKey: boolean;
  online: boolean;
  /** Last connection problem, when offline. */
  error: string | null;
  state: DeviceState | null;
  /** Id of the effect currently driving this device, if any. */
  effectId: string | null;
  /** Set when the live data points look like a different type than configured. */
  suggestedType: DeviceType | null;
}

/** A complete look for one light, applied in a single write. */
export interface Look {
  on: boolean;
  brightness?: number;
  temperature?: number;
  color?: Hsv;
}

export type Command =
  | { type: 'power'; on?: boolean; outlet?: number }
  | { type: 'brightness'; value: number }
  | { type: 'temperature'; value: number }
  | { type: 'color'; h: number; s: number; v?: number }
  | { type: 'look'; look: Look }
  | { type: 'countdown'; seconds: number; outlet?: number }
  | { type: 'raw'; dps: Dps };

export interface CommandResult {
  id: string;
  ok: boolean;
  error?: string;
}

export interface Group {
  id: string;
  name: string;
  deviceIds: string[];
}

export interface SceneEntry {
  deviceId: string;
  look: Look;
}

export interface Scene {
  id: string;
  name: string;
  entries: SceneEntry[];
}

/** A built-in scene: a palette spread across whichever lights it is applied to. */
export interface Preset {
  id: string;
  name: string;
  description: string;
  palette: Look[];
}

export type EffectKind = 'colorloop' | 'breathe' | 'candle' | 'aurora' | 'party' | 'sunrise';

export interface EffectInfo {
  kind: EffectKind;
  name: string;
  description: string;
  /** Swatches used to draw the effect's card. */
  swatches: string[];
  /** True when the effect ends by itself (sunrise). */
  finite: boolean;
}

export interface RunningEffect {
  id: string;
  kind: EffectKind;
  /** Resolved device ids. */
  deviceIds: string[];
  /** 1-100. For finite effects, higher means shorter. */
  speed: number;
  /** For finite effects: total length in minutes. */
  durationMin: number | null;
  startedAt: number;
}

export type Trigger = { type: 'time'; time: string } | { type: 'sun'; event: 'sunrise' | 'sunset'; offsetMin: number } | { type: 'once'; at: number };

export type Action =
  | { type: 'power'; targets: string[]; on: boolean }
  | { type: 'scene'; sceneId: string }
  | { type: 'preset'; presetId: string; targets: string[] }
  | { type: 'effect'; kind: EffectKind; targets: string[]; speed: number; durationMin?: number }
  | { type: 'stopEffects' };

export interface Schedule {
  id: string;
  name: string;
  enabled: boolean;
  trigger: Trigger;
  /** Weekdays it runs on, 0 = Sunday. Ignored for one-shot timers. */
  days: number[];
  action: Action;
  lastRunAt: number | null;
}

export interface Settings {
  latitude: number | null;
  longitude: number | null;
  /** Price per kWh in `currency`. */
  tariff: number;
  currency: string;
}

export interface EnergyDevice {
  id: string;
  name: string;
  online: boolean;
  watts: number | null;
  todayKwh: number;
  weekKwh: number;
}

export interface EnergyReport {
  devices: EnergyDevice[];
  /** Last 24 hours, oldest first; `start` is the hour's epoch ms. */
  hourly: { start: number; wh: number }[];
  /** Last 7 local days, oldest first; `start` is local midnight. */
  daily: { start: number; wh: number }[];
  /** Total draw over the last ~30 minutes. */
  live: { t: number; watts: number }[];
  totalWatts: number;
  todayKwh: number;
  weekKwh: number;
  tariff: number;
  currency: string;
}

export interface DiscoveredDevice {
  id: string;
  ip: string | null;
  version: string | null;
  productKey: string | null;
}

export interface Snapshot {
  demo: boolean;
  devices: Device[];
  groups: Group[];
  scenes: Scene[];
  presets: Preset[];
  effects: RunningEffect[];
  effectCatalog: EffectInfo[];
  schedules: Schedule[];
  settings: Settings;
  /** Today's sunrise and sunset (epoch ms) when a location is set. */
  sun: { sunrise: number; sunset: number } | null;
}

/** Pushed to subscribers (SSE on the server, direct callbacks in the browser demo). */
export type LuminaireEvent = { type: 'device'; device: Device } | { type: 'snapshot'; snapshot: Snapshot };

/** Target strings accepted wherever a set of devices is addressed. */
export const TARGET_ALL = 'all';
export const TARGET_LIGHTS = 'lights';
export const TARGET_PLUGS = 'plugs';
export const groupTarget = (groupId: string): string => `group:${groupId}`;
