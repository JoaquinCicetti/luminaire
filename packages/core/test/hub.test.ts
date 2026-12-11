import { afterEach, describe, expect, it } from 'vitest';
import { DeviceOfflineError, Hub, NoKeyError, simDriverFactory } from '../src/index.js';
import type { DeviceConfig, DeviceDriver, Dps } from '../src/index.js';

const config = (over: Partial<DeviceConfig> = {}): DeviceConfig => ({
  id: 'a',
  name: 'Lamp',
  ip: '10.0.0.2',
  key: 'k'.repeat(16),
  version: '3.3',
  type: 'rgb',
  ...over,
});
const instant = simDriverFactory({}, { latency: [0, 0] });

let hub: Hub;
afterEach(() => hub?.stop());

describe('Hub', () => {
  it('connects on first use and caches state', async () => {
    hub = new Hub(instant);
    hub.setDevices([config()]);
    expect(hub.get('a')).toMatchObject({ online: false, state: null });
    await hub.command('a', { type: 'brightness', value: 100 });
    expect(hub.get('a')).toMatchObject({ online: true, state: { brightness: 100 } });
  });

  it('runs queued commands in order so toggles see the previous result', async () => {
    hub = new Hub(simDriverFactory({ a: { dps: { '20': false } } }, { latency: [1, 5] }));
    hub.setDevices([config()]);
    await Promise.all([hub.command('a', { type: 'power' }), hub.command('a', { type: 'power' }), hub.command('a', { type: 'power' })]);
    expect(hub.get('a').state?.on).toBe(true);
  });

  it('refuses to talk to a device without a key', async () => {
    hub = new Hub(instant);
    hub.setDevices([config({ key: '' })]);
    await expect(hub.command('a', { type: 'power', on: true })).rejects.toBeInstanceOf(NoKeyError);
  });

  it('marks a device offline when the network fails, and recovers', async () => {
    let healthy = false;
    const driver: DeviceDriver = {
      connect: async () => {
        if (!healthy) throw new Error('EHOSTUNREACH');
      },
      disconnect: () => undefined,
      get: async (): Promise<Dps> => ({ '20': true, '22': 500 }),
      set: async () => undefined,
      onDps: () => undefined,
      onDisconnect: () => undefined,
    };
    hub = new Hub(() => driver);
    hub.setDevices([config()]);
    await expect(hub.refresh('a')).rejects.toBeInstanceOf(DeviceOfflineError);
    expect(hub.get('a')).toMatchObject({ online: false, error: 'EHOSTUNREACH' });
    healthy = true;
    await hub.refresh('a');
    expect(hub.get('a')).toMatchObject({ online: true, error: null });
  });

  it('times out a device that never answers', async () => {
    const driver: DeviceDriver = {
      connect: () => new Promise(() => undefined),
      disconnect: () => undefined,
      get: async () => ({}),
      set: async () => undefined,
      onDps: () => undefined,
      onDisconnect: () => undefined,
    };
    hub = new Hub(() => driver, { timeoutMs: 20 });
    hub.setDevices([config()]);
    await expect(hub.refresh('a')).rejects.toThrow(/timed out/);
  });

  it('notifies listeners only when something changed', async () => {
    hub = new Hub(instant);
    hub.setDevices([config()]);
    const seen: string[] = [];
    hub.onChange((id) => seen.push(id));
    await hub.refresh('a');
    await hub.refresh('a');
    expect(seen).toEqual(['a']);
  });

  it('drops devices that are no longer configured', () => {
    hub = new Hub(instant);
    hub.setDevices([config(), config({ id: 'b' })]);
    hub.setDevices([config({ id: 'b' })]);
    expect(hub.has('a')).toBe(false);
    expect(hub.list().map((d) => d.config.id)).toEqual(['b']);
  });

  it('flags a device whose data points look like another type', async () => {
    // A plug the user configured as a colour light.
    hub = new Hub(simDriverFactory({ a: { dps: { '1': true, '9': 0, '18': 0, '19': 0, '20': 2200 } } }, { latency: [0, 0] }));
    hub.setDevices([config({ type: 'rgb' })]);
    await hub.refresh('a');
    expect(hub.get('a').suggestedType).toBe('plug');
    hub.setDevices([config({ type: 'plug' })]);
    await hub.refresh('a');
    expect(hub.get('a').suggestedType).toBeNull();
  });
});
