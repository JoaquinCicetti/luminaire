// The application facade. Every capability of Luminaire is a method here; the
// Express server and the in-browser demo are both thin shells around it.

import type { DriverFactory } from './driver.js';
import { EFFECT_CATALOG, EffectEngine } from './effects.js';
import { EnergyTracker } from './energy.js';
import { NotFoundError, ValidationError, errorMessage } from './errors.js';
import { Hub } from './hub.js';
import type { HubDevice, HubOptions } from './hub.js';
import { PRESETS } from './presets.js';
import { Scheduler } from './scheduler.js';
import type { Location } from './scheduler.js';
import {
  captureInputSchema,
  commandSchema,
  deviceInputSchema,
  effectInputSchema,
  groupInputSchema,
  parse,
  sceneInputSchema,
  scheduleInputSchema,
  settingsInputSchema,
  targetsSchema,
} from './schemas.js';
import type { Store } from './store.js';
import { sunTimes } from './sun.js';
import { DEVICE_TYPES, PROTOCOL_VERSIONS, TARGET_ALL, TARGET_LIGHTS, TARGET_PLUGS } from './types.js';
import type {
  Action,
  Command,
  CommandResult,
  Device,
  DeviceConfig,
  DeviceType,
  DiscoveredDevice,
  EnergyReport,
  Group,
  Look,
  LuminaireEvent,
  ProtocolVersion,
  RunningEffect,
  Scene,
  Schedule,
  Settings,
  Snapshot,
} from './types.js';

export interface LuminaireOptions {
  store: Store;
  driverFactory: DriverFactory;
  /** LAN discovery; absent where it is not possible (the browser). */
  discover?: () => Promise<DiscoveredDevice[]>;
  /** Simulated home: devices need no key. */
  demo?: boolean;
  hub?: HubOptions;
  log?: (message: string) => void;
}

const DEFAULT_SETTINGS: Settings = { latitude: null, longitude: null, tariff: 0.15, currency: '$' };
const GROUP_PREFIX = 'group:';
const ENERGY_FLUSH_MS = 60_000;
const ENERGY_SAMPLE_MS = 10_000;

const newId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Accept whatever older config files contain and coerce it into shape. */
function normalizeDevices(raw: unknown): DeviceConfig[] {
  const list: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? Array.isArray((raw as { devices?: unknown }).devices)
        ? (raw as { devices: unknown[] }).devices
        : Object.values(raw)
      : [];
  const devices: DeviceConfig[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const d = item as Record<string, unknown>;
    if (typeof d.id !== 'string' || !d.id || devices.some((x) => x.id === d.id)) continue;
    devices.push({
      id: d.id,
      name: typeof d.name === 'string' && d.name ? d.name : d.id,
      ip: typeof d.ip === 'string' ? d.ip : '',
      key: typeof d.key === 'string' ? d.key : '',
      version: PROTOCOL_VERSIONS.includes(d.version as ProtocolVersion) ? (d.version as ProtocolVersion) : '3.3',
      type: DEVICE_TYPES.includes(d.type as DeviceType) ? (d.type as DeviceType) : 'rgb',
    });
  }
  return devices;
}

function normalizeGroups(raw: unknown): Group[] {
  const list: unknown[] = Array.isArray(raw) ? raw : Array.isArray((raw as { groups?: unknown })?.groups) ? (raw as { groups: unknown[] }).groups : [];
  return list
    .filter((g): g is Group => !!g && typeof (g as Group).id === 'string' && typeof (g as Group).name === 'string')
    .map((g) => ({ id: g.id, name: g.name, deviceIds: Array.isArray(g.deviceIds) ? g.deviceIds.filter((x) => typeof x === 'string') : [] }));
}

export class Luminaire {
  private devices: DeviceConfig[] = [];
  private groups: Group[] = [];
  private scenes: Scene[] = [];
  private schedules: Schedule[] = [];
  private settings: Settings = DEFAULT_SETTINGS;

  private readonly hub: Hub;
  private readonly effects: EffectEngine;
  private readonly scheduler: Scheduler;
  private readonly energy: EnergyTracker;
  private readonly listeners = new Set<(event: LuminaireEvent) => void>();
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private sampleTimer: ReturnType<typeof setInterval> | null = null;
  private discovering: Promise<DiscoveredDevice[]> | null = null;
  /** Serializes config writes so concurrent requests cannot interleave. */
  private writes: Promise<unknown> = Promise.resolve();

  private constructor(private readonly options: LuminaireOptions) {
    this.hub = new Hub(options.driverFactory, options.hub);
    this.energy = new EnergyTracker(options.store);
    this.effects = new EffectEngine(
      (deviceId, look) => this.hub.command(deviceId, { type: 'look', look }),
      () => this.emitSnapshot(),
    );
    this.scheduler = new Scheduler({
      getSchedules: () => this.schedules,
      getLocation: () => this.location(),
      fire: (schedule) => void this.fire(schedule),
    });
    this.hub.onChange((id) => this.onDeviceChange(id));
  }

  static async create(options: LuminaireOptions): Promise<Luminaire> {
    const app = new Luminaire(options);
    const { store } = options;
    app.devices = normalizeDevices(await store.load<unknown>('devices', []));
    app.groups = normalizeGroups(await store.load<unknown>('groups', []));
    app.scenes = await store.load<Scene[]>('scenes', []);
    app.schedules = await store.load<Schedule[]>('schedules', []);
    app.settings = { ...DEFAULT_SETTINGS, ...(await store.load<Partial<Settings>>('settings', {})) };
    await app.energy.load();
    app.hub.setDevices(app.devices);
    return app;
  }

  /** Begin talking to devices and running schedules. */
  start(): void {
    this.hub.start();
    this.scheduler.start();
    this.flushTimer = setInterval(() => void this.energy.flush(), ENERGY_FLUSH_MS);
    // Sample on a fixed clock rather than on change: a steady load never
    // "changes" but still consumes energy.
    this.sampleTimer = setInterval(() => this.sampleEnergy(), ENERGY_SAMPLE_MS);
  }

  private sampleEnergy(): void {
    for (const { config, online, state } of this.hub.list()) {
      if (config.type === 'plug') this.energy.record(config.id, online && state?.kind === 'plug' ? state.power : null);
    }
    this.energy.sampleLive();
  }

  async stop(): Promise<void> {
    this.effects.stopAll();
    this.scheduler.stop();
    this.hub.stop();
    if (this.flushTimer) clearInterval(this.flushTimer);
    if (this.sampleTimer) clearInterval(this.sampleTimer);
    await this.energy.flush();
    await this.writes;
  }

  // --- events ---------------------------------------------------------------

  subscribe(listener: (event: LuminaireEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: LuminaireEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  private emitSnapshot(): void {
    if (this.listeners.size) this.emit({ type: 'snapshot', snapshot: this.snapshot() });
  }

  private onDeviceChange(id: string): void {
    if (!this.hub.has(id)) return;
    this.emit({ type: 'device', device: this.toDevice(this.hub.get(id)) });
  }

  private log(message: string): void {
    this.options.log?.(message);
  }

  // --- reads ----------------------------------------------------------------

  private toDevice({ config, online, error, state, suggestedType }: HubDevice): Device {
    return {
      id: config.id,
      name: config.name,
      ip: config.ip,
      version: config.version,
      type: config.type,
      hasKey: Boolean(config.key),
      online,
      error,
      state,
      effectId: this.effects.effectFor(config.id),
      suggestedType,
    };
  }

  private location(): Location | null {
    const { latitude, longitude } = this.settings;
    return latitude == null || longitude == null ? null : { latitude, longitude };
  }

  listDevices(): Device[] {
    return this.hub.list().map((d) => this.toDevice(d));
  }

  snapshot(): Snapshot {
    const location = this.location();
    return {
      demo: Boolean(this.options.demo),
      devices: this.listDevices(),
      groups: this.groups,
      scenes: this.scenes,
      presets: PRESETS,
      effects: this.effects.list(),
      effectCatalog: EFFECT_CATALOG,
      schedules: this.schedules,
      settings: this.settings,
      sun: location ? sunTimes(new Date(), location.latitude, location.longitude) : null,
    };
  }

  energyReport(): EnergyReport {
    return this.energy.report(this.listDevices(), this.settings);
  }

  // --- persistence ----------------------------------------------------------

  /** Queue a mutation plus its save; resolves with the mutation's result. */
  private write<T>(key: string, mutate: () => T, value: () => unknown): Promise<T> {
    const run = this.writes.then(async () => {
      const result = mutate();
      await this.options.store.save(key, value());
      return result;
    });
    this.writes = run.catch(() => undefined);
    return run;
  }

  private saveGroups = (mutate: () => void): Promise<void> => this.write('groups', mutate, () => this.groups);
  private saveScenes = (mutate: () => void): Promise<void> => this.write('scenes', mutate, () => this.scenes);
  private saveSchedules = (mutate: () => void): Promise<void> => this.write('schedules', mutate, () => this.schedules);

  // --- targets --------------------------------------------------------------

  /** Expand target strings (`all`, `lights`, `plugs`, `group:<id>`, device ids) to device ids. */
  private resolve(targets: string[]): string[] {
    const ids = new Set<string>();
    for (const target of targets) {
      if (target === TARGET_ALL) this.devices.forEach((d) => ids.add(d.id));
      else if (target === TARGET_LIGHTS) this.devices.filter((d) => d.type !== 'plug').forEach((d) => ids.add(d.id));
      else if (target === TARGET_PLUGS) this.devices.filter((d) => d.type === 'plug').forEach((d) => ids.add(d.id));
      else if (target.startsWith(GROUP_PREFIX)) {
        const group = this.groups.find((g) => g.id === target.slice(GROUP_PREFIX.length));
        if (!group) throw new NotFoundError('Group');
        group.deviceIds.forEach((id) => ids.add(id));
      } else {
        if (!this.hub.has(target)) throw new NotFoundError('Device');
        ids.add(target);
      }
    }
    return [...ids].filter((id) => this.hub.has(id));
  }

  private lightsOf(targets: string[]): string[] {
    const lights = this.resolve(targets).filter((id) => this.devices.find((d) => d.id === id)?.type !== 'plug');
    if (lights.length === 0) throw new ValidationError('No lights in that selection');
    return lights;
  }

  /** Devices that can take part in a fan-out: plugs skip light-only commands. */
  private async fanOut(ids: string[], send: (id: string, index: number) => Promise<void>): Promise<CommandResult[]> {
    return Promise.all(
      ids.map(async (id, index) => {
        try {
          await send(id, index);
          return { id, ok: true };
        } catch (err) {
          return { id, ok: false, error: errorMessage(err) };
        }
      }),
    );
  }

  // --- control --------------------------------------------------------------

  /** Send one command to every device behind the targets. */
  async command(targetsInput: unknown, commandInput: unknown): Promise<CommandResult[]> {
    const command = parse(commandSchema, commandInput) as Command;
    let ids = this.resolve(parse(targetsSchema, targetsInput));
    const lightOnly = command.type === 'brightness' || command.type === 'temperature' || command.type === 'color';
    // A group can mix lights and plugs; only an explicit single target should
    // report "plugs cannot do that".
    if (lightOnly && ids.length > 1) ids = ids.filter((id) => this.devices.find((d) => d.id === id)?.type !== 'plug');
    for (const id of ids) this.effects.release(id);
    return this.fanOut(ids, (id) => this.hub.command(id, command));
  }

  async refreshDevice(id: string): Promise<Device> {
    await this.hub.refresh(id);
    return this.toDevice(this.hub.get(id));
  }

  // --- devices --------------------------------------------------------------

  async saveDevice(input: unknown): Promise<Device> {
    const data = parse(deviceInputSchema, input);
    await this.write(
      'devices',
      () => {
        const existing = this.devices.find((d) => d.id === data.id);
        const config: DeviceConfig = {
          id: data.id,
          name: data.name ?? existing?.name ?? data.id,
          ip: data.ip ?? existing?.ip ?? '',
          key: data.key || existing?.key || (this.options.demo ? 'demo' : ''),
          version: (data.version as ProtocolVersion | undefined) ?? existing?.version ?? '3.3',
          type: (data.type as DeviceType | undefined) ?? existing?.type ?? 'rgb',
        };
        this.devices = existing ? this.devices.map((d) => (d.id === config.id ? config : d)) : [...this.devices, config];
        this.hub.setDevices(this.devices);
        this.log(`${existing ? 'updated' : 'added'} device ${config.name} (${config.ip || 'no ip'}, v${config.version}, ${config.type})`);
      },
      () => this.devices,
    );
    this.emitSnapshot();
    return this.toDevice(this.hub.get(data.id));
  }

  async deleteDevice(id: string): Promise<void> {
    if (!this.devices.some((d) => d.id === id)) throw new NotFoundError('Device');
    this.effects.release(id, false);
    await this.write(
      'devices',
      () => {
        this.devices = this.devices.filter((d) => d.id !== id);
        this.hub.setDevices(this.devices);
      },
      () => this.devices,
    );
    // Remove every reference so nothing points at a device that is gone.
    await this.saveGroups(() => {
      this.groups = this.groups.map((g) => ({ ...g, deviceIds: g.deviceIds.filter((x) => x !== id) })).filter((g) => g.deviceIds.length);
    });
    await this.saveScenes(() => {
      this.scenes = this.scenes.map((s) => ({ ...s, entries: s.entries.filter((e) => e.deviceId !== id) })).filter((s) => s.entries.length);
    });
    await this.pruneSchedules();
    this.energy.forget(id);
    this.emitSnapshot();
  }

  /** Drop schedule targets that no longer exist, and schedules left with nothing to do. */
  private pruneSchedules(): Promise<void> {
    const alive = (target: string): boolean =>
      target === TARGET_ALL ||
      target === TARGET_LIGHTS ||
      target === TARGET_PLUGS ||
      (target.startsWith(GROUP_PREFIX) ? this.groups.some((g) => g.id === target.slice(GROUP_PREFIX.length)) : this.hub.has(target));
    return this.saveSchedules(() => {
      this.schedules = this.schedules.flatMap((schedule) => {
        const { action } = schedule;
        if (action.type === 'scene') return this.scenes.some((s) => s.id === action.sceneId) ? [schedule] : [];
        if (action.type === 'stopEffects') return [schedule];
        const targets = action.targets.filter(alive);
        return targets.length ? [{ ...schedule, action: { ...action, targets } }] : [];
      });
    });
  }

  async discover(): Promise<DiscoveredDevice[]> {
    if (!this.options.discover) throw new ValidationError('Discovery is not available here');
    // Share one scan between concurrent callers; the UDP ports cannot be bound twice.
    this.discovering ??= this.options.discover().finally(() => {
      this.discovering = null;
    });
    return this.discovering;
  }

  // --- groups ---------------------------------------------------------------

  async saveGroup(input: unknown): Promise<Group> {
    const data = parse(groupInputSchema, input);
    for (const id of data.deviceIds) if (!this.hub.has(id)) throw new NotFoundError('Device');
    const group: Group = { id: data.id ?? newId('grp'), name: data.name, deviceIds: [...new Set(data.deviceIds)] };
    await this.saveGroups(() => {
      this.groups = this.groups.some((g) => g.id === group.id) ? this.groups.map((g) => (g.id === group.id ? group : g)) : [...this.groups, group];
    });
    this.emitSnapshot();
    return group;
  }

  async deleteGroup(id: string): Promise<void> {
    if (!this.groups.some((g) => g.id === id)) throw new NotFoundError('Group');
    await this.saveGroups(() => {
      this.groups = this.groups.filter((g) => g.id !== id);
    });
    await this.pruneSchedules();
    this.emitSnapshot();
  }

  // --- scenes and presets ---------------------------------------------------

  async saveScene(input: unknown): Promise<Scene> {
    const data = parse(sceneInputSchema, input);
    const entries = data.entries.filter((e) => this.hub.has(e.deviceId));
    if (entries.length === 0) throw new ValidationError('None of the devices in this scene exist here');
    const scene: Scene = { id: data.id ?? newId('scn'), name: data.name, entries };
    await this.saveScenes(() => {
      this.scenes = this.scenes.some((s) => s.id === scene.id) ? this.scenes.map((s) => (s.id === scene.id ? scene : s)) : [...this.scenes, scene];
    });
    this.emitSnapshot();
    return scene;
  }

  /** Save what the targeted devices are doing right now as a scene. */
  async captureScene(input: unknown): Promise<Scene> {
    const data = parse(captureInputSchema, input);
    const entries = this.resolve(data.targets ?? [TARGET_ALL]).flatMap((deviceId) => {
      const { state } = this.hub.get(deviceId);
      if (!state) return [];
      let look: Look;
      if (state.kind === 'plug' || !state.on) look = { on: state.on };
      else if (state.mode === 'colour' && state.color) look = { on: true, color: state.color };
      else look = { on: true, brightness: state.brightness, temperature: state.temperature };
      return [{ deviceId, look }];
    });
    if (entries.length === 0) throw new ValidationError('No device has reported its state yet, so there is nothing to capture');
    return this.saveScene({ name: data.name, entries });
  }

  async deleteScene(id: string): Promise<void> {
    if (!this.scenes.some((s) => s.id === id)) throw new NotFoundError('Scene');
    await this.saveScenes(() => {
      this.scenes = this.scenes.filter((s) => s.id !== id);
    });
    await this.pruneSchedules();
    this.emitSnapshot();
  }

  async applyScene(id: string): Promise<CommandResult[]> {
    const scene = this.scenes.find((s) => s.id === id);
    if (!scene) throw new NotFoundError('Scene');
    const entries = scene.entries.filter((e) => this.hub.has(e.deviceId));
    for (const entry of entries) this.effects.release(entry.deviceId);
    return this.fanOut(
      entries.map((e) => e.deviceId),
      (deviceId, index) => this.hub.command(deviceId, { type: 'look', look: entries[index]!.look }),
    );
  }

  async applyPreset(presetId: string, targetsInput: unknown): Promise<CommandResult[]> {
    const preset = PRESETS.find((p) => p.id === presetId);
    if (!preset) throw new NotFoundError('Preset');
    const ids = this.lightsOf(parse(targetsSchema, targetsInput));
    for (const id of ids) this.effects.release(id);
    return this.fanOut(ids, (id, index) => this.hub.command(id, { type: 'look', look: preset.palette[index % preset.palette.length]! }));
  }

  // --- effects --------------------------------------------------------------

  startEffect(input: unknown): RunningEffect {
    const data = parse(effectInputSchema, input);
    const effect = this.effects.start({ kind: data.kind, deviceIds: this.lightsOf(data.targets), speed: data.speed, durationMin: data.durationMin });
    this.log(`effect ${effect.kind} started on ${effect.deviceIds.length} light(s)`);
    return effect;
  }

  stopEffect(id: string): void {
    if (!this.effects.stop(id)) throw new NotFoundError('Effect');
  }

  stopAllEffects(): void {
    this.effects.stopAll();
  }

  // --- schedules ------------------------------------------------------------

  private checkAction(action: Action): void {
    if (action.type === 'scene' && !this.scenes.some((s) => s.id === action.sceneId)) throw new NotFoundError('Scene');
    if (action.type === 'preset' && !PRESETS.some((p) => p.id === action.presetId)) throw new NotFoundError('Preset');
    if ('targets' in action) this.resolve(action.targets);
  }

  async saveSchedule(input: unknown): Promise<Schedule> {
    const data = parse(scheduleInputSchema, input);
    this.checkAction(data.action);
    if (data.trigger.type === 'sun' && !this.location()) {
      throw new ValidationError('Set your location in Settings before using sunrise or sunset');
    }
    if (data.trigger.type !== 'once' && data.days.length === 0) throw new ValidationError('Pick at least one day');
    const previous = this.schedules.find((s) => s.id === data.id);
    const schedule: Schedule = {
      id: data.id ?? newId('sch'),
      name: data.name,
      enabled: data.enabled,
      trigger: data.trigger,
      days: [...new Set(data.days)].sort(),
      action: data.action,
      lastRunAt: previous?.lastRunAt ?? null,
    };
    await this.saveSchedules(() => {
      this.schedules = previous ? this.schedules.map((s) => (s.id === schedule.id ? schedule : s)) : [...this.schedules, schedule];
    });
    this.emitSnapshot();
    return schedule;
  }

  async deleteSchedule(id: string): Promise<void> {
    if (!this.schedules.some((s) => s.id === id)) throw new NotFoundError('Schedule');
    await this.saveSchedules(() => {
      this.schedules = this.schedules.filter((s) => s.id !== id);
    });
    this.emitSnapshot();
  }

  private async runAction(action: Action): Promise<CommandResult[]> {
    switch (action.type) {
      case 'power':
        return this.command(action.targets, { type: 'power', on: action.on });
      case 'scene':
        return this.applyScene(action.sceneId);
      case 'preset':
        return this.applyPreset(action.presetId, action.targets);
      case 'effect':
        this.startEffect(action);
        return [];
      case 'stopEffects':
        this.stopAllEffects();
        return [];
    }
  }

  private async fire(schedule: Schedule): Promise<void> {
    try {
      const results = await this.runAction(schedule.action);
      const failed = results.filter((r) => !r.ok).length;
      this.log(`schedule "${schedule.name}" ran${failed ? `, ${failed} device(s) failed` : ''}`);
    } catch (err) {
      this.log(`schedule "${schedule.name}" failed: ${errorMessage(err)}`);
    }
    await this.saveSchedules(() => {
      // One-shot timers are spent once they fire.
      this.schedules =
        schedule.trigger.type === 'once'
          ? this.schedules.filter((s) => s.id !== schedule.id)
          : this.schedules.map((s) => (s.id === schedule.id ? { ...s, lastRunAt: Date.now() } : s));
    });
    this.emitSnapshot();
  }

  // --- settings -------------------------------------------------------------

  async saveSettings(input: unknown): Promise<Settings> {
    const data = parse(settingsInputSchema, input);
    await this.write(
      'settings',
      () => {
        this.settings = data;
      },
      () => this.settings,
    );
    this.emitSnapshot();
    return this.settings;
  }

  /** Demo only: load a week of plausible energy history. */
  seedEnergy(buckets: Record<string, Record<string, number>>): void {
    this.energy.seed(buckets);
  }
}
