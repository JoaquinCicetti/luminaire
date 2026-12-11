import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EFFECTS, EFFECT_KINDS, EffectEngine, EnergyTracker, MemoryStore, lookSchema } from '../src/index.js';
import type { Device, Look } from '../src/index.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('effects', () => {
  it('every effect produces valid looks across its whole run', () => {
    for (const kind of EFFECT_KINDS) {
      for (let tick = 0; tick < 200; tick++) {
        const look = EFFECTS[kind].frame({
          tick,
          index: tick % 3,
          count: 3,
          elapsedMs: tick * 900,
          progress: tick / 199,
          speed: 1 + (tick % 100),
          random: Math.random,
        });
        expect(lookSchema.safeParse(look).success, `${kind} at tick ${tick}`).toBe(true);
      }
    }
  });

  it('plays frames on a timer and stops on request', async () => {
    const sent: [string, Look][] = [];
    const engine = new EffectEngine(
      async (id, look) => void sent.push([id, look]),
      () => undefined,
    );
    const effect = engine.start({ kind: 'colorloop', deviceIds: ['a', 'b'], speed: 100 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent.length).toBeGreaterThan(6);
    engine.stop(effect.id);
    const count = sent.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent.length).toBe(count);
  });

  it('moves a light to the newest effect and ends empty effects', () => {
    const engine = new EffectEngine(
      async () => undefined,
      () => undefined,
    );
    engine.start({ kind: 'candle', deviceIds: ['a', 'b'], speed: 50 });
    const second = engine.start({ kind: 'party', deviceIds: ['a'], speed: 50 });
    expect(engine.effectFor('a')).toBe(second.id);
    expect(engine.list()).toHaveLength(2);
    engine.release('b');
    expect(engine.list()).toHaveLength(1);
    engine.stopAll();
  });

  it('drops a light that keeps failing', async () => {
    const engine = new EffectEngine(
      async () => Promise.reject(new Error('offline')),
      () => undefined,
    );
    engine.start({ kind: 'party', deviceIds: ['a'], speed: 100 });
    await vi.advanceTimersByTimeAsync(3000);
    expect(engine.list()).toHaveLength(0);
  });

  it('ends a sunrise by itself', async () => {
    const engine = new EffectEngine(
      async () => undefined,
      () => undefined,
    );
    engine.start({ kind: 'sunrise', deviceIds: ['a'], speed: 50, durationMin: 1 });
    await vi.advanceTimersByTimeAsync(59_000);
    expect(engine.list()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(4000);
    expect(engine.list()).toHaveLength(0);
  });
});

describe('EnergyTracker', () => {
  const plug: Device = {
    id: 'p',
    name: 'Plug',
    ip: '',
    version: '3.3',
    type: 'plug',
    hasKey: true,
    online: true,
    error: null,
    state: { kind: 'plug', on: true, outlets: [true], countdown: 0, power: 100, voltage: 220, current: 455 },
    effectId: null,
    suggestedType: null,
  };
  const settings = { latitude: null, longitude: null, tariff: 0.2, currency: '$' };

  it('integrates power into energy', () => {
    const energy = new EnergyTracker(new MemoryStore());
    const start = new Date(2026, 2, 2, 10, 0).getTime();
    // 100 W held for 30 minutes is 50 Wh.
    for (let s = 0; s <= 1800; s += 10) energy.record('p', 100, start + s * 1000);
    const report = energy.report([plug], settings, start + 1800_000);
    expect(report.todayKwh).toBeCloseTo(0.05, 3);
    expect(report.hourly[23]!.wh).toBeCloseTo(50, 0);
    expect(report.totalWatts).toBe(100);
  });

  it('does not invent energy across an offline gap', () => {
    const energy = new EnergyTracker(new MemoryStore());
    const start = new Date(2026, 2, 2, 10, 0).getTime();
    energy.record('p', 1000, start);
    energy.record('p', 1000, start + 3_600_000);
    expect(energy.report([plug], settings, start + 3_600_000).todayKwh).toBe(0);
  });

  it('persists and reloads its history', async () => {
    const store = new MemoryStore();
    const energy = new EnergyTracker(store);
    const start = new Date(2026, 2, 2, 10, 0).getTime();
    vi.setSystemTime(start + 60_000);
    energy.record('p', 600, start);
    energy.record('p', 600, start + 60_000);
    await energy.flush();
    const reloaded = new EnergyTracker(store);
    await reloaded.load();
    expect(reloaded.report([plug], settings, start + 60_000).todayKwh).toBeCloseTo(0.01, 3);
  });
});
