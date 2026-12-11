import { hsvToHex, temperatureToHex } from '@luminaire/core';
import type { Device, Look, Schedule, Snapshot } from '@luminaire/core';

const OFF_COLOUR = '#3a3f4d';

/** The colour a device is emitting right now, for tinting its card. */
export function lampColour(device: Device): string {
  const { state } = device;
  if (!device.online || !state || !state.on) return OFF_COLOUR;
  if (state.kind === 'plug') return '#7fd6b0';
  if (state.mode === 'colour' && state.color) return hsvToHex({ ...state.color, v: Math.max(55, state.color.v) });
  return temperatureToHex(state.temperature);
}

export function lookColour(look: Look): string {
  if (!look.on) return OFF_COLOUR;
  if (look.color) return hsvToHex({ ...look.color, v: Math.max(35, look.color.v) });
  return temperatureToHex(look.temperature ?? 30);
}

export const formatWatts = (watts: number | null): string =>
  watts == null ? 'no meter' : watts >= 1000 ? `${(watts / 1000).toFixed(2)} kW` : `${watts.toFixed(watts < 10 ? 1 : 0)} W`;

export const formatKwh = (kwh: number): string => `${kwh.toFixed(kwh < 10 ? 2 : 1)} kWh`;

export const formatMoney = (amount: number, currency: string): string => `${currency}${amount.toFixed(2)}`;

export const formatTime = (t: number): string => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min${s && m < 5 ? ` ${s} s` : ''}`;
  return `${s} s`;
}

/** "today 19:42", "tomorrow 07:00", "Thu 07:00". */
export function formatWhen(t: number, now = Date.now()): string {
  const day = (ms: number): number => new Date(ms).setHours(0, 0, 0, 0);
  const days = Math.round((day(t) - day(now)) / 86_400_000);
  const label = days === 0 ? 'today' : days === 1 ? 'tomorrow' : new Date(t).toLocaleDateString([], { weekday: 'short' });
  return `${label} ${formatTime(t)}`;
}

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function describeDays(days: number[]): string {
  if (days.length === 7) return 'Every day';
  const sorted = [...days].sort();
  if (sorted.join() === '1,2,3,4,5') return 'Weekdays';
  if (sorted.join() === '0,6') return 'Weekends';
  return sorted.map((d) => DAY_NAMES[d]).join(', ');
}

/** Human name for a target string. */
export function targetName(target: string, snapshot: Snapshot): string {
  if (target === 'all') return 'Everything';
  if (target === 'lights') return 'All lights';
  if (target === 'plugs') return 'All plugs';
  if (target.startsWith('group:')) return snapshot.groups.find((g) => g.id === target.slice(6))?.name ?? 'Deleted room';
  return snapshot.devices.find((d) => d.id === target)?.name ?? 'Deleted device';
}

export function describeAction(schedule: Schedule, snapshot: Snapshot): string {
  const { action } = schedule;
  const names = (targets: string[]): string => targets.map((t) => targetName(t, snapshot)).join(', ');
  switch (action.type) {
    case 'power':
      return `Turn ${action.on ? 'on' : 'off'} ${names(action.targets)}`;
    case 'scene':
      return `Apply scene "${snapshot.scenes.find((s) => s.id === action.sceneId)?.name ?? 'deleted'}"`;
    case 'preset':
      return `${snapshot.presets.find((p) => p.id === action.presetId)?.name ?? 'Preset'} on ${names(action.targets)}`;
    case 'effect':
      return `Start ${snapshot.effectCatalog.find((e) => e.kind === action.kind)?.name ?? action.kind} on ${names(action.targets)}`;
    case 'stopEffects':
      return 'Stop all effects';
  }
}

export function describeTrigger(schedule: Schedule): string {
  const { trigger } = schedule;
  switch (trigger.type) {
    case 'time':
      return trigger.time;
    case 'once':
      return formatWhen(trigger.at);
    case 'sun': {
      const offset = Math.abs(trigger.offsetMin);
      const base = trigger.event === 'sunrise' ? 'Sunrise' : 'Sunset';
      return offset === 0 ? base : `${offset} min ${trigger.offsetMin < 0 ? 'before' : 'after'} ${base.toLowerCase()}`;
    }
  }
}
