import { sunTimes } from './sun.js';
import type { Schedule } from './types.js';

export interface Location {
  latitude: number;
  longitude: number;
}

const DAY_MS = 86_400_000;

/** When a repeating schedule fires on the local day of `day`, ignoring weekdays. */
export function occurrenceOn(schedule: Schedule, day: Date, location: Location | null): number | null {
  const { trigger } = schedule;
  switch (trigger.type) {
    case 'once':
      return trigger.at;
    case 'time': {
      const [h, m] = trigger.time.split(':').map(Number);
      return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h ?? 0, m ?? 0).getTime();
    }
    case 'sun': {
      if (!location) return null;
      const sun = sunTimes(day, location.latitude, location.longitude);
      return sun ? sun[trigger.event] + trigger.offsetMin * 60_000 : null;
    }
  }
}

/** Next time the schedule will fire after `from`, or null if it never will. */
export function nextRun(schedule: Schedule, from: number, location: Location | null): number | null {
  if (!schedule.enabled) return null;
  if (schedule.trigger.type === 'once') return schedule.trigger.at > from ? schedule.trigger.at : null;
  if (schedule.days.length === 0) return null;
  for (let offset = 0; offset <= 7; offset++) {
    const day = new Date(from + offset * DAY_MS);
    if (!schedule.days.includes(day.getDay())) continue;
    const at = occurrenceOn(schedule, day, location);
    if (at != null && at > from) return at;
  }
  return null;
}

/** Schedules whose fire time falls in the window (after, upTo]. */
export function dueBetween(schedules: Schedule[], after: number, upTo: number, location: Location | null): Schedule[] {
  return schedules.filter((schedule) => {
    if (!schedule.enabled) return false;
    if (schedule.trigger.type === 'once') return schedule.trigger.at > after && schedule.trigger.at <= upTo;
    const day = new Date(upTo);
    if (!schedule.days.includes(day.getDay())) return false;
    const at = occurrenceOn(schedule, day, location);
    return at != null && at > after && at <= upTo;
  });
}

export interface SchedulerOptions {
  getSchedules: () => Schedule[];
  getLocation: () => Location | null;
  fire: (schedule: Schedule) => void;
  tickMs?: number;
}

/** Checks the clock on a short interval and fires whatever became due. */
export class Scheduler {
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTick = 0;

  constructor(private readonly options: SchedulerOptions) {}

  start(): void {
    if (this.timer) return;
    this.lastTick = Date.now();
    this.timer = setInterval(() => this.tick(Date.now()), this.options.tickMs ?? 5000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  tick(now: number): void {
    // After a long pause (laptop asleep) do not replay everything that was missed.
    const after = Math.max(this.lastTick, now - 5 * 60_000);
    this.lastTick = now;
    for (const schedule of dueBetween(this.options.getSchedules(), after, now, this.options.getLocation())) {
      this.options.fire(schedule);
    }
  }
}
