// Animated effects. Each effect is a pure function from time to a Look, and the
// engine plays it across a set of lights at a rate the bulbs can keep up with.

import { hsvToHex } from './color.js';
import type { EffectInfo, EffectKind, Look, RunningEffect } from './types.js';

export interface FrameContext {
  /** Frames rendered so far, starting at 0. */
  tick: number;
  /** Position of this light among the effect's lights, and how many there are. */
  index: number;
  count: number;
  elapsedMs: number;
  /** 0..1 through a finite effect; always 0 for endless ones. */
  progress: number;
  speed: number;
  random: () => number;
}

interface EffectDef {
  info: EffectInfo;
  /** Time between frames at a given speed (1-100). */
  intervalMs: (speed: number) => number;
  frame: (ctx: FrameContext) => Look;
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const bySpeed = (slow: number, fast: number, speed: number): number => Math.round(lerp(slow, fast, (speed - 1) / 99));
const swatch = (h: number, s: number, v: number): string => hsvToHex({ h, s, v });

const PARTY_HUES = [0, 30, 55, 120, 180, 215, 260, 300, 330];

export const EFFECTS: Record<EffectKind, EffectDef> = {
  colorloop: {
    info: {
      kind: 'colorloop',
      name: 'Colour loop',
      description: 'A slow rainbow, offset across your lights',
      swatches: [0, 60, 130, 200, 280].map((h) => swatch(h, 90, 100)),
      finite: false,
    },
    intervalMs: (speed) => bySpeed(3000, 450, speed),
    frame: ({ tick, index, count }) => ({
      on: true,
      color: { h: (tick * 14 + (index * 360) / Math.max(1, count)) % 360, s: 100, v: 100 },
    }),
  },
  breathe: {
    info: {
      kind: 'breathe',
      name: 'Breathe',
      description: 'Warm white swelling and fading',
      swatches: [swatch(32, 60, 35), swatch(32, 55, 70), swatch(32, 45, 100)],
      finite: false,
    },
    intervalMs: () => 800,
    frame: ({ elapsedMs, speed }) => {
      const periodMs = bySpeed(14_000, 3500, speed);
      const wave = 0.5 - 0.5 * Math.cos((2 * Math.PI * elapsedMs) / periodMs);
      return { on: true, brightness: Math.round(lerp(8, 100, wave)), temperature: 20 };
    },
  },
  candle: {
    info: {
      kind: 'candle',
      name: 'Candle',
      description: 'Uneven amber flicker, each light on its own',
      swatches: [swatch(22, 100, 60), swatch(30, 92, 85), swatch(36, 85, 70)],
      finite: false,
    },
    intervalMs: (speed) => bySpeed(1100, 280, speed),
    frame: ({ random }) => ({
      on: true,
      color: { h: Math.round(lerp(20, 36, random())), s: Math.round(lerp(84, 100, random())), v: Math.round(lerp(32, 78, random() ** 0.7)) },
    }),
  },
  aurora: {
    info: {
      kind: 'aurora',
      name: 'Aurora',
      description: 'Greens, teals and violets drifting past each other',
      swatches: [swatch(140, 85, 85), swatch(175, 85, 85), swatch(215, 80, 85), swatch(275, 75, 85)],
      finite: false,
    },
    intervalMs: (speed) => bySpeed(4500, 1000, speed),
    frame: ({ elapsedMs, index, speed }) => {
      const periodMs = bySpeed(90_000, 14_000, speed);
      const phase = (2 * Math.PI * elapsedMs) / periodMs + index * 1.9;
      return {
        on: true,
        color: { h: Math.round(205 + 80 * Math.sin(phase)), s: 82, v: Math.round(78 + 18 * Math.sin(phase * 1.7)) },
      };
    },
  },
  party: {
    info: {
      kind: 'party',
      name: 'Party',
      description: 'Hard cuts between saturated colours',
      swatches: [300, 180, 55, 0, 260].map((h) => swatch(h, 100, 100)),
      finite: false,
    },
    intervalMs: (speed) => bySpeed(1800, 350, speed),
    frame: ({ random }) => ({
      on: true,
      color: { h: PARTY_HUES[Math.floor(random() * PARTY_HUES.length)] ?? 0, s: 100, v: 100 },
    }),
  },
  sunrise: {
    info: {
      kind: 'sunrise',
      name: 'Sunrise',
      description: 'From a deep red glow to full morning light, then it stays on',
      swatches: [swatch(5, 100, 25), swatch(20, 95, 60), swatch(34, 70, 90), swatch(40, 25, 100)],
      finite: true,
    },
    intervalMs: () => 2000,
    frame: ({ progress }) => {
      if (progress < 0.5) {
        const t = progress / 0.5;
        return { on: true, color: { h: Math.round(lerp(4, 34, t)), s: Math.round(lerp(100, 72, t)), v: Math.round(lerp(2, 55, t)) } };
      }
      const t = (progress - 0.5) / 0.5;
      return { on: true, brightness: Math.round(lerp(55, 100, t)), temperature: Math.round(lerp(0, 45, t)) };
    },
  },
};

export const EFFECT_KINDS = Object.keys(EFFECTS) as EffectKind[];
export const EFFECT_CATALOG: EffectInfo[] = EFFECT_KINDS.map((kind) => EFFECTS[kind].info);

/** Consecutive failed writes after which a light is dropped from an effect. */
const MAX_FAILURES = 3;

interface Run {
  effect: RunningEffect;
  timer: ReturnType<typeof setInterval>;
  tick: number;
  busy: Set<string>;
  failures: Map<string, number>;
}

export interface StartEffect {
  kind: EffectKind;
  deviceIds: string[];
  speed: number;
  durationMin?: number;
}

export class EffectEngine {
  private readonly runs = new Map<string, Run>();
  private seq = 0;

  constructor(
    private readonly send: (deviceId: string, look: Look) => Promise<void>,
    private readonly onChange: () => void,
    private readonly random: () => number = Math.random,
  ) {}

  list(): RunningEffect[] {
    return [...this.runs.values()].map((r) => ({ ...r.effect, deviceIds: [...r.effect.deviceIds] }));
  }

  effectFor(deviceId: string): string | null {
    for (const run of this.runs.values()) if (run.effect.deviceIds.includes(deviceId)) return run.effect.id;
    return null;
  }

  start({ kind, deviceIds, speed, durationMin }: StartEffect): RunningEffect {
    const def = EFFECTS[kind];
    // A light can only follow one effect at a time.
    for (const id of deviceIds) this.release(id, false);
    const effect: RunningEffect = {
      id: `fx-${Date.now().toString(36)}-${(this.seq++).toString(36)}`,
      kind,
      deviceIds: [...deviceIds],
      speed,
      durationMin: def.info.finite ? (durationMin ?? 20) : null,
      startedAt: Date.now(),
    };
    const run: Run = {
      effect,
      timer: setInterval(() => this.step(run), def.intervalMs(speed)),
      tick: 0,
      busy: new Set(),
      failures: new Map(),
    };
    this.runs.set(effect.id, run);
    this.step(run);
    this.onChange();
    return effect;
  }

  private step(run: Run): void {
    const { effect } = run;
    const def = EFFECTS[effect.kind];
    const elapsedMs = Date.now() - effect.startedAt;
    const durationMs = (effect.durationMin ?? 0) * 60_000;
    const progress = durationMs ? Math.min(1, elapsedMs / durationMs) : 0;
    const count = effect.deviceIds.length;

    effect.deviceIds.forEach((deviceId, index) => {
      // Skip a frame rather than queue behind a slow bulb.
      if (run.busy.has(deviceId)) return;
      const look = def.frame({ tick: run.tick, index, count, elapsedMs, progress, speed: effect.speed, random: this.random });
      run.busy.add(deviceId);
      this.send(deviceId, look)
        .then(
          () => run.failures.delete(deviceId),
          () => {
            const failures = (run.failures.get(deviceId) ?? 0) + 1;
            run.failures.set(deviceId, failures);
            if (failures >= MAX_FAILURES) this.release(deviceId);
          },
        )
        .finally(() => run.busy.delete(deviceId));
    });
    run.tick++;
    if (def.info.finite && progress >= 1) this.stop(effect.id);
  }

  stop(id: string): boolean {
    const run = this.runs.get(id);
    if (!run) return false;
    clearInterval(run.timer);
    this.runs.delete(id);
    this.onChange();
    return true;
  }

  stopAll(): void {
    for (const id of [...this.runs.keys()]) this.stop(id);
  }

  /** Take one light out of whatever effect is driving it. */
  release(deviceId: string, notify = true): void {
    for (const run of this.runs.values()) {
      const at = run.effect.deviceIds.indexOf(deviceId);
      if (at === -1) continue;
      run.effect.deviceIds.splice(at, 1);
      if (run.effect.deviceIds.length === 0) {
        clearInterval(run.timer);
        this.runs.delete(run.effect.id);
      }
      if (notify) this.onChange();
    }
  }
}
