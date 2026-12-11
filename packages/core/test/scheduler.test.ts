import { describe, expect, it } from 'vitest';
import { dueBetween, nextRun, sunTimes } from '../src/index.js';
import type { Schedule } from '../src/index.js';

const schedule = (over: Partial<Schedule>): Schedule => ({
  id: 's',
  name: 'Test',
  enabled: true,
  trigger: { type: 'time', time: '07:30' },
  days: [0, 1, 2, 3, 4, 5, 6],
  action: { type: 'stopEffects' },
  lastRunAt: null,
  ...over,
});

const at = (y: number, m: number, d: number, h = 0, min = 0): number => new Date(y, m - 1, d, h, min).getTime();

describe('sunTimes', () => {
  it('matches published times for Buenos Aires within a few minutes', () => {
    const sun = sunTimes(new Date(Date.UTC(2026, 11, 10, 15)), -34.6, -58.38)!;
    // Published for 10 Dec 2026: sunrise 05:34, sunset 19:58 local (UTC-3).
    expect(Math.abs(sun.sunrise - Date.UTC(2026, 11, 10, 8, 34))).toBeLessThan(5 * 60_000);
    expect(Math.abs(sun.sunset - Date.UTC(2026, 11, 10, 22, 58))).toBeLessThan(5 * 60_000);
  });

  it('returns null when the sun does not set', () => {
    expect(sunTimes(new Date(Date.UTC(2026, 5, 21, 12)), 78.2, 15.6)).toBeNull();
  });
});

describe('dueBetween', () => {
  it('fires a daily schedule once, in the window that contains its time', () => {
    const s = schedule({});
    expect(dueBetween([s], at(2026, 3, 2, 7, 29), at(2026, 3, 2, 7, 30), null)).toEqual([s]);
    expect(dueBetween([s], at(2026, 3, 2, 7, 30), at(2026, 3, 2, 7, 31), null)).toEqual([]);
  });

  it('respects weekdays and the enabled flag', () => {
    const monday = at(2026, 3, 2, 7, 30);
    expect(new Date(monday).getDay()).toBe(1);
    expect(dueBetween([schedule({ days: [2] })], monday - 1000, monday, null)).toEqual([]);
    expect(dueBetween([schedule({ enabled: false })], monday - 1000, monday, null)).toEqual([]);
  });

  it('fires one-shot timers by absolute time', () => {
    const s = schedule({ trigger: { type: 'once', at: 5000 } });
    expect(dueBetween([s], 4000, 5000, null)).toEqual([s]);
    expect(dueBetween([s], 5000, 6000, null)).toEqual([]);
  });

  it('skips sun schedules without a location', () => {
    const s = schedule({ trigger: { type: 'sun', event: 'sunset', offsetMin: 0 } });
    expect(dueBetween([s], 0, at(2026, 3, 2, 23, 59), null)).toEqual([]);
  });
});

describe('nextRun', () => {
  it('finds the next allowed weekday', () => {
    const friday = at(2026, 3, 6, 12);
    const next = nextRun(schedule({ days: [1] }), friday, null)!;
    expect(new Date(next).getDay()).toBe(1);
    expect(next).toBe(at(2026, 3, 9, 7, 30));
  });

  it('applies the offset to sunset', () => {
    const location = { latitude: -34.6, longitude: -58.38 };
    const from = Date.UTC(2026, 11, 10, 12);
    const plain = nextRun(schedule({ trigger: { type: 'sun', event: 'sunset', offsetMin: 0 } }), from, location)!;
    const early = nextRun(schedule({ trigger: { type: 'sun', event: 'sunset', offsetMin: -30 } }), from, location)!;
    expect(plain - early).toBe(30 * 60_000);
  });

  it('is null for paused schedules and spent timers', () => {
    expect(nextRun(schedule({ enabled: false }), 0, null)).toBeNull();
    expect(nextRun(schedule({ trigger: { type: 'once', at: 10 } }), 20, null)).toBeNull();
  });
});
