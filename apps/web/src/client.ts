// The dashboard talks to Luminaire through this interface. Normally that is the
// HTTP API; in the hosted demo it is the same core logic running in the page.

import { createDemo } from '@luminaire/core';
import type {
  CaptureInput,
  Command,
  CommandResult,
  Device,
  DeviceInput,
  DiscoveredDevice,
  EffectInput,
  EnergyReport,
  Group,
  GroupInput,
  Luminaire,
  LuminaireEvent,
  RunningEffect,
  Scene,
  SceneInput,
  Schedule,
  ScheduleInput,
  Settings,
  SettingsInput,
} from '@luminaire/core';

export interface Client {
  /** Live updates. `onStatus` reports whether the stream is connected. */
  subscribe(onEvent: (event: LuminaireEvent) => void, onStatus: (connected: boolean) => void): () => void;
  command(targets: string[], command: Command): Promise<CommandResult[]>;
  saveDevice(input: DeviceInput): Promise<Device>;
  deleteDevice(id: string): Promise<void>;
  discover(): Promise<DiscoveredDevice[]>;
  saveGroup(input: GroupInput): Promise<Group>;
  deleteGroup(id: string): Promise<void>;
  saveScene(input: SceneInput): Promise<Scene>;
  captureScene(input: CaptureInput): Promise<Scene>;
  applyScene(id: string): Promise<CommandResult[]>;
  deleteScene(id: string): Promise<void>;
  applyPreset(id: string, targets: string[]): Promise<CommandResult[]>;
  startEffect(input: EffectInput): Promise<RunningEffect>;
  stopEffect(id: string): Promise<void>;
  stopAllEffects(): Promise<void>;
  saveSchedule(input: ScheduleInput): Promise<Schedule>;
  deleteSchedule(id: string): Promise<void>;
  energy(): Promise<EnergyReport>;
  saveSettings(input: SettingsInput): Promise<Settings>;
}

const TOKEN_KEY = 'luminaire.token';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export const getToken = (): string => localStorage.getItem(TOKEN_KEY) ?? '';
export const setToken = (token: string): void => localStorage.setItem(TOKEN_KEY, token);

class HttpClient implements Client {
  private async call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = getToken();
    const response = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message = (data as { error?: string } | null)?.error ?? `Request failed (${response.status})`;
      throw new ApiError(message, response.status);
    }
    return data as T;
  }

  subscribe(onEvent: (event: LuminaireEvent) => void, onStatus: (connected: boolean) => void): () => void {
    const token = getToken();
    // EventSource cannot send headers, so the token travels in the query string.
    const source = new EventSource(`/api/events${token ? `?token=${encodeURIComponent(token)}` : ''}`);
    source.onopen = () => onStatus(true);
    source.onerror = () => onStatus(false);
    source.onmessage = (message) => onEvent(JSON.parse(message.data as string) as LuminaireEvent);
    return () => source.close();
  }

  /** Used once at startup to tell "needs a token" apart from "server is down". */
  async probe(): Promise<void> {
    await this.call('GET', '/snapshot');
  }

  command = (targets: string[], command: Command) => this.call<{ results: CommandResult[] }>('POST', '/command', { targets, command }).then((r) => r.results);
  saveDevice = (input: DeviceInput) => this.call<{ device: Device }>('POST', '/devices', input).then((r) => r.device);
  deleteDevice = (id: string) => this.call<void>('DELETE', `/devices/${encodeURIComponent(id)}`);
  discover = () => this.call<{ found: DiscoveredDevice[] }>('GET', '/discover').then((r) => r.found);
  saveGroup = (input: GroupInput) => this.call<{ group: Group }>('POST', '/groups', input).then((r) => r.group);
  deleteGroup = (id: string) => this.call<void>('DELETE', `/groups/${encodeURIComponent(id)}`);
  saveScene = (input: SceneInput) => this.call<{ scene: Scene }>('POST', '/scenes', input).then((r) => r.scene);
  captureScene = (input: CaptureInput) => this.call<{ scene: Scene }>('POST', '/scenes/capture', input).then((r) => r.scene);
  applyScene = (id: string) => this.call<{ results: CommandResult[] }>('POST', `/scenes/${encodeURIComponent(id)}/apply`).then((r) => r.results);
  deleteScene = (id: string) => this.call<void>('DELETE', `/scenes/${encodeURIComponent(id)}`);
  applyPreset = (id: string, targets: string[]) =>
    this.call<{ results: CommandResult[] }>('POST', `/presets/${encodeURIComponent(id)}/apply`, { targets }).then((r) => r.results);
  startEffect = (input: EffectInput) => this.call<{ effect: RunningEffect }>('POST', '/effects', input).then((r) => r.effect);
  stopEffect = (id: string) => this.call<void>('DELETE', `/effects/${encodeURIComponent(id)}`);
  stopAllEffects = () => this.call<void>('DELETE', '/effects');
  saveSchedule = (input: ScheduleInput) => this.call<{ schedule: Schedule }>('POST', '/schedules', input).then((r) => r.schedule);
  deleteSchedule = (id: string) => this.call<void>('DELETE', `/schedules/${encodeURIComponent(id)}`);
  energy = () => this.call<EnergyReport>('GET', '/energy');
  saveSettings = (input: SettingsInput) => this.call<{ settings: Settings }>('PUT', '/settings', input).then((r) => r.settings);
}

/** Runs the whole application in the page on simulated devices. */
class LocalClient implements Client {
  private readonly app: Promise<Luminaire> = createDemo().then((app) => {
    app.start();
    return app;
  });

  subscribe(onEvent: (event: LuminaireEvent) => void, onStatus: (connected: boolean) => void): () => void {
    let unsubscribe = (): void => undefined;
    let cancelled = false;
    void this.app.then((app) => {
      if (cancelled) return;
      onStatus(true);
      onEvent({ type: 'snapshot', snapshot: app.snapshot() });
      unsubscribe = app.subscribe(onEvent);
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }

  command = async (targets: string[], command: Command) => (await this.app).command(targets, command);
  saveDevice = async (input: DeviceInput) => (await this.app).saveDevice(input);
  deleteDevice = async (id: string) => (await this.app).deleteDevice(id);
  discover = async () => (await this.app).discover();
  saveGroup = async (input: GroupInput) => (await this.app).saveGroup(input);
  deleteGroup = async (id: string) => (await this.app).deleteGroup(id);
  saveScene = async (input: SceneInput) => (await this.app).saveScene(input);
  captureScene = async (input: CaptureInput) => (await this.app).captureScene(input);
  applyScene = async (id: string) => (await this.app).applyScene(id);
  deleteScene = async (id: string) => (await this.app).deleteScene(id);
  applyPreset = async (id: string, targets: string[]) => (await this.app).applyPreset(id, targets);
  startEffect = async (input: EffectInput) => (await this.app).startEffect(input);
  stopEffect = async (id: string) => (await this.app).stopEffect(id);
  stopAllEffects = async () => (await this.app).stopAllEffects();
  saveSchedule = async (input: ScheduleInput) => (await this.app).saveSchedule(input);
  deleteSchedule = async (id: string) => (await this.app).deleteSchedule(id);
  energy = async () => (await this.app).energyReport();
  saveSettings = async (input: SettingsInput) => (await this.app).saveSettings(input);
}

/** True in the backend-free build (`npm run build:demo`). */
export const IS_STATIC_DEMO = import.meta.env.MODE === 'demo';

export const httpClient = IS_STATIC_DEMO ? null : new HttpClient();
export const client: Client = httpClient ?? new LocalClient();
