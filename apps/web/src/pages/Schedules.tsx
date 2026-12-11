import { nextRun } from '@luminaire/core';
import type { Action, EffectKind, Schedule, ScheduleInput, Snapshot, Trigger } from '@luminaire/core';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { client } from '../client';
import { DAY_NAMES, describeAction, describeDays, describeTrigger, formatWhen } from '../format';
import { run } from '../store';
import { ConfirmButton, Empty, Modal, PageHead, Segmented, Switch, TargetPicker } from '../ui';

type When = 'time' | 'sunrise' | 'sunset' | 'timer';
type Do = 'on' | 'off' | 'preset' | 'scene' | 'effect' | 'stopEffects';

const TIMER_MINUTES = [1, 5, 15, 30, 60, 120];

const toInput = (s: Schedule): ScheduleInput => ({ id: s.id, name: s.name, enabled: s.enabled, trigger: s.trigger, days: s.days, action: s.action });

function initialDo(action: Action | undefined): Do {
  if (!action) return 'off';
  if (action.type === 'power') return action.on ? 'on' : 'off';
  return action.type;
}

function ScheduleForm({ schedule, snapshot, onClose }: { schedule: Schedule | null; snapshot: Snapshot; onClose: () => void }) {
  const trigger = schedule?.trigger;
  const action = schedule?.action;
  const hasLocation = snapshot.settings.latitude != null && snapshot.settings.longitude != null;

  const [when, setWhen] = useState<When>(trigger?.type === 'sun' ? trigger.event : trigger?.type === 'once' ? 'timer' : 'time');
  const [time, setTime] = useState(trigger?.type === 'time' ? trigger.time : '19:00');
  const [offsetMin, setOffsetMin] = useState(trigger?.type === 'sun' ? trigger.offsetMin : 0);
  const [timerMin, setTimerMin] = useState(30);
  const [days, setDays] = useState<number[]>(schedule?.days ?? [0, 1, 2, 3, 4, 5, 6]);
  const [what, setWhat] = useState<Do>(initialDo(action));
  const [targets, setTargets] = useState<string[]>(action && 'targets' in action ? action.targets : ['all']);
  const [presetId, setPresetId] = useState(action?.type === 'preset' ? action.presetId : (snapshot.presets[0]?.id ?? ''));
  const [sceneId, setSceneId] = useState(action?.type === 'scene' ? action.sceneId : (snapshot.scenes[0]?.id ?? ''));
  const [kind, setKind] = useState<EffectKind>(action?.type === 'effect' ? action.kind : 'sunrise');

  const lightsOnly = what === 'preset' || what === 'effect';
  const needsTargets = what !== 'scene' && what !== 'stopEffects';

  const build = (name: string): ScheduleInput => {
    const nextTrigger: Trigger =
      when === 'time'
        ? { type: 'time', time }
        : when === 'timer'
          ? { type: 'once', at: Date.now() + timerMin * 60_000 }
          : { type: 'sun', event: when, offsetMin };
    // Switching to a lights-only action keeps device picks but not "everything".
    const scoped = lightsOnly ? targets.map((t) => (t === 'all' ? 'lights' : t)) : targets.map((t) => (t === 'lights' ? 'all' : t));
    const nextAction: Action =
      what === 'on' || what === 'off'
        ? { type: 'power', targets: scoped, on: what === 'on' }
        : what === 'preset'
          ? { type: 'preset', presetId, targets: scoped }
          : what === 'scene'
            ? { type: 'scene', sceneId }
            : what === 'effect'
              ? { type: 'effect', kind, targets: scoped, speed: 50, durationMin: 20 }
              : { type: 'stopEffects' };
    return { id: schedule?.id, name, enabled: schedule?.enabled ?? true, trigger: nextTrigger, days, action: nextAction };
  };

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    const saved = await run(client.saveSchedule(build(name)), when === 'timer' ? 'Timer started' : 'Schedule saved');
    if (saved) onClose();
  };

  return (
    <Modal title={schedule ? 'Edit schedule' : 'New schedule'} onClose={onClose} wide>
      <form className="form" onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>Name</span>
          <input name="name" defaultValue={schedule?.name ?? ''} placeholder="Evening lights" required maxLength={60} autoFocus />
        </label>

        <div className="field">
          <span>When</span>
          <Segmented
            label="When"
            value={when}
            onChange={setWhen}
            options={[
              { value: 'time', label: 'At a time' },
              { value: 'sunrise', label: 'Sunrise' },
              { value: 'sunset', label: 'Sunset' },
              { value: 'timer', label: 'In a while' },
            ]}
          />
        </div>
        {when === 'time' && (
          <label className="field field--inline">
            <span>Time</span>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} required />
          </label>
        )}
        {(when === 'sunrise' || when === 'sunset') &&
          (hasLocation ? (
            <label className="field field--inline">
              <span>Minutes after {when} (negative for before)</span>
              <input type="number" min={-180} max={180} step={5} value={offsetMin} onChange={(e) => setOffsetMin(Number(e.target.value))} />
            </label>
          ) : (
            <p className="form__warn">Set your location in Settings first, so Luminaire can work out when the sun rises and sets.</p>
          ))}
        {when === 'timer' ? (
          <label className="field field--inline">
            <span>Run once in</span>
            <select value={timerMin} onChange={(e) => setTimerMin(Number(e.target.value))}>
              {TIMER_MINUTES.map((m) => (
                <option key={m} value={m}>
                  {m < 60 ? `${m} min` : `${m / 60} h`}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="field">
            <span>On</span>
            <div className="chips" role="group" aria-label="Days">
              {DAY_NAMES.map((dayName, day) => (
                <button
                  key={dayName}
                  type="button"
                  className="chip"
                  aria-pressed={days.includes(day)}
                  onClick={() => setDays(days.includes(day) ? days.filter((d) => d !== day) : [...days, day])}
                >
                  {dayName}
                </button>
              ))}
            </div>
          </div>
        )}

        <label className="field">
          <span>Do this</span>
          <select value={what} onChange={(e) => setWhat(e.target.value as Do)}>
            <option value="on">Turn on</option>
            <option value="off">Turn off</option>
            <option value="preset">Apply a preset</option>
            {snapshot.scenes.length > 0 && <option value="scene">Apply one of your scenes</option>}
            <option value="effect">Start an effect</option>
            <option value="stopEffects">Stop all effects</option>
          </select>
        </label>
        {what === 'preset' && (
          <label className="field">
            <span>Preset</span>
            <select value={presetId} onChange={(e) => setPresetId(e.target.value)}>
              {snapshot.presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {what === 'scene' && (
          <label className="field">
            <span>Scene</span>
            <select value={sceneId} onChange={(e) => setSceneId(e.target.value)}>
              {snapshot.scenes.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {what === 'effect' && (
          <label className="field">
            <span>Effect</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as EffectKind)}>
              {snapshot.effectCatalog.map((e) => (
                <option key={e.kind} value={e.kind}>
                  {e.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {needsTargets && (
          <div className="field">
            <span>For</span>
            <TargetPicker
              snapshot={snapshot}
              value={targets.map((t) => (lightsOnly && t === 'all' ? 'lights' : !lightsOnly && t === 'lights' ? 'all' : t))}
              onChange={setTargets}
              lightsOnly={lightsOnly}
            />
          </div>
        )}

        <footer className="form__actions">
          <button type="button" className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" disabled={(when === 'sunrise' || when === 'sunset') && !hasLocation}>
            {when === 'timer' ? 'Start timer' : 'Save schedule'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function Schedules({ snapshot }: { snapshot: Snapshot }) {
  const [editing, setEditing] = useState<Schedule | 'new' | null>(null);
  const { latitude, longitude } = snapshot.settings;
  const location = latitude != null && longitude != null ? { latitude, longitude } : null;
  const hasDevices = snapshot.devices.length > 0;

  return (
    <>
      <PageHead
        title="Schedules"
        hint={
          snapshot.sun
            ? `Today the sun rises at ${formatWhen(snapshot.sun.sunrise).replace('today ', '')} and sets at ${formatWhen(snapshot.sun.sunset).replace('today ', '')}.`
            : 'Run things at a set time, with the sun, or after a delay.'
        }
      >
        {hasDevices && (
          <button type="button" className="btn btn--primary" onClick={() => setEditing('new')}>
            New schedule
          </button>
        )}
      </PageHead>
      {snapshot.schedules.length === 0 ? (
        <Empty title="Nothing scheduled">
          {hasDevices
            ? 'Wake up to a sunrise fade, switch the coffee machine off at ten, or turn everything off in half an hour.'
            : 'Add a device first, then schedule it.'}
        </Empty>
      ) : (
        <ul className="rows">
          {snapshot.schedules.map((schedule) => {
            const next = nextRun(schedule, Date.now(), location);
            return (
              <li key={schedule.id} className={`row${schedule.enabled ? '' : ' is-off'}`}>
                <Switch
                  on={schedule.enabled}
                  label={`${schedule.name} enabled`}
                  onChange={(enabled) => void run(client.saveSchedule({ ...toInput(schedule), enabled }))}
                />
                <div className="row__main">
                  <strong>{schedule.name}</strong>
                  <span>{describeAction(schedule, snapshot)}</span>
                </div>
                <div className="row__when">
                  <strong>{describeTrigger(schedule)}</strong>
                  <span>{schedule.trigger.type === 'once' ? 'One time' : describeDays(schedule.days)}</span>
                </div>
                <div className="row__next">{schedule.enabled ? (next ? `Next: ${formatWhen(next)}` : 'Will not run') : 'Paused'}</div>
                <div className="row__actions">
                  {schedule.trigger.type !== 'once' && (
                    <button type="button" className="btn btn--quiet" onClick={() => setEditing(schedule)}>
                      Edit
                    </button>
                  )}
                  <ConfirmButton label="Delete" confirm="Delete?" onConfirm={() => void run(client.deleteSchedule(schedule.id), 'Schedule deleted')} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing && <ScheduleForm schedule={editing === 'new' ? null : editing} snapshot={snapshot} onClose={() => setEditing(null)} />}
    </>
  );
}
