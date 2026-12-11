import { afterEach, describe, expect, it } from 'vitest';
import { Luminaire, MemoryStore, NotFoundError, ValidationError, simDriverFactory } from '../src/index.js';

const KEY = 'a'.repeat(16);
let app: Luminaire;
let store: MemoryStore;

async function create(seed: Record<string, unknown> = {}): Promise<Luminaire> {
  store = new MemoryStore(seed);
  app = await Luminaire.create({ store, driverFactory: simDriverFactory({}, { latency: [0, 0] }) });
  return app;
}

async function withDevices(): Promise<void> {
  await create();
  await app.saveDevice({ id: 'lamp', name: 'Lamp', ip: '10.0.0.2', key: KEY, type: 'rgb' });
  await app.saveDevice({ id: 'spot', name: 'Spot', ip: '10.0.0.3', key: KEY, type: 'white' });
  await app.saveDevice({ id: 'plug', name: 'Plug', ip: '10.0.0.4', key: KEY, type: 'plug' });
}

afterEach(() => app?.stop());

describe('Luminaire', () => {
  it('never exposes the local key', async () => {
    await withDevices();
    expect(JSON.stringify(app.snapshot())).not.toContain(KEY);
    expect(app.listDevices()[0]).toMatchObject({ hasKey: true });
  });

  it('keeps the stored key when an edit omits it', async () => {
    await withDevices();
    await app.saveDevice({ id: 'lamp', name: 'Renamed', key: '' });
    const saved = await store.load<{ id: string; key: string; name: string }[]>('devices', []);
    expect(saved.find((d) => d.id === 'lamp')).toMatchObject({ key: KEY, name: 'Renamed', ip: '10.0.0.2' });
  });

  it('rejects malformed input', async () => {
    await create();
    await expect(app.saveDevice({ id: 'x', key: 'short' })).rejects.toBeInstanceOf(ValidationError);
    await expect(app.saveDevice({ id: 'x', ip: '999.1.1.1' })).rejects.toBeInstanceOf(ValidationError);
    await expect(app.command(['all'], { type: 'brightness' })).rejects.toBeInstanceOf(ValidationError);
    await expect(app.command(['nope'], { type: 'power', on: true })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('reads config files written by older versions', async () => {
    await create({ devices: { devices: [{ id: 'old', key: KEY }, { id: 'old' }, { name: 'no id' }, null] }, groups: { groups: [{ id: 'g', name: 'G' }] } });
    expect(app.listDevices()).toMatchObject([{ id: 'old', name: 'old', version: '3.3', type: 'rgb' }]);
    expect(app.snapshot().groups).toEqual([{ id: 'g', name: 'G', deviceIds: [] }]);
  });

  it('fans a command out and reports each device', async () => {
    await withDevices();
    const results = await app.command(['all'], { type: 'power', on: false });
    expect(results).toEqual([
      { id: 'lamp', ok: true },
      { id: 'spot', ok: true },
      { id: 'plug', ok: true },
    ]);
    expect(app.listDevices().every((d) => d.state?.on === false)).toBe(true);
  });

  it('leaves plugs out of light commands sent to a mixed selection', async () => {
    await withDevices();
    const results = await app.command(['all'], { type: 'brightness', value: 10 });
    expect(results.map((r) => r.id)).toEqual(['lamp', 'spot']);
    const single = await app.command(['plug'], { type: 'brightness', value: 10 });
    expect(single[0]).toMatchObject({ ok: false });
  });

  it('gives every new group its own id, even after deletions', async () => {
    await withDevices();
    const a = await app.saveGroup({ name: 'Room', deviceIds: ['lamp'] });
    const b = await app.saveGroup({ name: 'Room', deviceIds: ['spot'] });
    await app.deleteGroup(a.id);
    const c = await app.saveGroup({ name: 'Room', deviceIds: ['plug'] });
    expect(new Set([a.id, b.id, c.id]).size).toBe(3);
    expect(app.snapshot().groups.map((g) => g.deviceIds)).toEqual([['spot'], ['plug']]);
  });

  it('removes a deleted device from groups, scenes and schedules', async () => {
    await withDevices();
    await app.refreshDevice('lamp');
    await app.refreshDevice('plug');
    const both = await app.saveGroup({ name: 'Both', deviceIds: ['lamp', 'plug'] });
    await app.saveGroup({ name: 'Solo', deviceIds: ['lamp'] });
    await app.captureScene({ name: 'Now', targets: ['lamp', 'plug'] });
    await app.captureScene({ name: 'Lamp only', targets: ['lamp'] });
    await app.saveSchedule({ name: 'Lamp off', trigger: { type: 'time', time: '23:00' }, action: { type: 'power', targets: ['lamp'], on: false } });
    await app.saveSchedule({ name: 'Mixed', trigger: { type: 'time', time: '23:00' }, action: { type: 'power', targets: ['lamp', 'plug'], on: false } });

    await app.deleteDevice('lamp');
    const snapshot = app.snapshot();
    expect(snapshot.groups).toEqual([{ id: both.id, name: 'Both', deviceIds: ['plug'] }]);
    expect(snapshot.scenes.map((s) => [s.name, s.entries.map((e) => e.deviceId)])).toEqual([['Now', ['plug']]]);
    expect(snapshot.schedules.map((s) => s.name)).toEqual(['Mixed']);
    expect(snapshot.schedules[0]!.action).toMatchObject({ targets: ['plug'] });
  });

  it('captures and replays a scene', async () => {
    await withDevices();
    await app.command(['lamp'], { type: 'color', h: 200, s: 90, v: 70 });
    await app.command(['plug'], { type: 'power', on: false });
    const scene = await app.captureScene({ name: 'Blue' });
    await app.command(['all'], { type: 'power', on: true });
    await app.command(['lamp'], { type: 'temperature', value: 0 });
    await app.applyScene(scene.id);
    const byId = Object.fromEntries(app.listDevices().map((d) => [d.id, d.state]));
    expect(byId.lamp).toMatchObject({ mode: 'colour', color: { h: 200, s: 90, v: 70 } });
    expect(byId.plug).toMatchObject({ on: false });
  });

  it('applies a preset to lights only, and stops an effect when a light is touched', async () => {
    await withDevices();
    const results = await app.applyPreset('ocean', ['all']);
    expect(results.map((r) => r.id)).toEqual(['lamp', 'spot']);
    await expect(app.applyPreset('ocean', ['plug'])).rejects.toBeInstanceOf(ValidationError);

    const effect = app.startEffect({ kind: 'colorloop', targets: ['lights'], speed: 50 });
    expect(app.listDevices().find((d) => d.id === 'lamp')!.effectId).toBe(effect.id);
    await app.command(['lamp'], { type: 'power', on: true });
    expect(app.listDevices().find((d) => d.id === 'lamp')!.effectId).toBeNull();
    expect(app.snapshot().effects[0]!.deviceIds).toEqual(['spot']);
  });

  it('requires a location for sun schedules', async () => {
    await withDevices();
    const sunset = { name: 'Dusk', trigger: { type: 'sun', event: 'sunset', offsetMin: 0 }, action: { type: 'power', targets: ['all'], on: true } };
    await expect(app.saveSchedule(sunset)).rejects.toBeInstanceOf(ValidationError);
    await app.saveSettings({ latitude: 10, longitude: 10, tariff: 0.2, currency: '$' });
    await expect(app.saveSchedule(sunset)).resolves.toMatchObject({ name: 'Dusk' });
    expect(app.snapshot().sun).not.toBeNull();
  });

  it('pushes device updates to subscribers', async () => {
    await withDevices();
    const events: string[] = [];
    app.subscribe((event) => events.push(event.type === 'device' ? `device:${event.device.id}` : event.type));
    await app.command(['lamp'], { type: 'brightness', value: 5 });
    expect(events).toContain('device:lamp');
  });
});
