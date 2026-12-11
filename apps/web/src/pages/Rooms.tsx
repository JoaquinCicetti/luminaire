import type { Command, Group, Snapshot } from '@luminaire/core';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { client } from '../client';
import { run } from '../store';
import { ConfirmButton, Empty, Fader, Modal, PageHead, useLive } from '../ui';
import { PresetStrip } from './Dashboard';

const HUE_TRACK = 'linear-gradient(90deg,#ff4d4d,#ffd24d,#6dff4d,#4dffd2,#4d8bff,#b84dff,#ff4d8b,#ff4d4d)';
const TEMPERATURE_TRACK = 'linear-gradient(90deg,#ffb25c,#fff1dc,#cde2ff)';

function RoomCard({ group, snapshot, onEdit }: { group: Group; snapshot: Snapshot; onEdit: () => void }) {
  const target = [`group:${group.id}`];
  const send = (command: Command): void => void run(client.command(target, command));
  const members = snapshot.devices.filter((d) => group.deviceIds.includes(d.id));
  const lights = members.flatMap((d) => (d.online && d.state?.kind === 'light' ? [d.state] : []));
  const average = (pick: (s: (typeof lights)[number]) => number, fallback: number): number =>
    lights.length ? Math.round(lights.reduce((sum, s) => sum + pick(s), 0) / lights.length) : fallback;
  const on = members.filter((d) => d.online && d.state?.on).length;

  const [brightness, setBrightness] = useLive(
    average((s) => s.brightness, 50),
    (value) => send({ type: 'brightness', value }),
  );
  const [temperature, setTemperature] = useLive(
    average((s) => s.temperature, 50),
    (value) => send({ type: 'temperature', value }),
  );
  const [hue, setHue] = useLive(lights.find((s) => s.mode === 'colour')?.color?.h ?? 30, (h) => send({ type: 'color', h, s: 90 }));
  const hasLights = members.some((d) => d.type !== 'plug');
  const hasColour = members.some((d) => d.type === 'rgb');

  return (
    <article className="card card--room">
      <header className="card__head">
        <div className="card__title">
          <h3>{group.name}</h3>
          <p>
            {on} of {members.length} on
          </p>
        </div>
        <div className="card__headactions">
          <button type="button" className="btn" onClick={() => send({ type: 'power', on: true })}>
            On
          </button>
          <button type="button" className="btn" onClick={() => send({ type: 'power', on: false })}>
            Off
          </button>
        </div>
      </header>
      <p className="card__members">{members.map((d) => d.name).join(', ')}</p>
      {hasLights && (
        <div className="card__controls">
          <Fader label="Brightness" value={brightness} onChange={setBrightness} />
          <Fader
            label="Temperature"
            value={temperature}
            track={TEMPERATURE_TRACK}
            display={temperature < 30 ? 'Warm' : temperature < 65 ? 'Neutral' : 'Cool'}
            onChange={setTemperature}
          />
          {hasColour && <Fader label="Colour" value={hue} max={360} track={HUE_TRACK} display={`${Math.round(hue)}°`} onChange={setHue} />}
          <PresetStrip presets={snapshot.presets} targets={target} />
        </div>
      )}
      <footer className="card__foot">
        <button type="button" className="btn btn--quiet" onClick={onEdit}>
          Edit
        </button>
        <ConfirmButton label="Delete" confirm="Delete this room?" onConfirm={() => void run(client.deleteGroup(group.id), 'Room deleted')} />
      </footer>
    </article>
  );
}

function RoomForm({ group, snapshot, onClose }: { group: Group | null; snapshot: Snapshot; onClose: () => void }) {
  const [ids, setIds] = useState<string[]>(group?.deviceIds ?? []);
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    const saved = await run(client.saveGroup({ id: group?.id, name, deviceIds: ids }), group ? 'Room saved' : 'Room created');
    if (saved) onClose();
  };
  return (
    <Modal title={group ? 'Edit room' : 'New room'} onClose={onClose}>
      <form className="form" onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>Name</span>
          <input name="name" defaultValue={group?.name ?? ''} placeholder="Living room" required maxLength={60} autoFocus />
        </label>
        <fieldset className="field">
          <legend>Devices in this room</legend>
          <div className="checklist">
            {snapshot.devices.map((d) => (
              <label key={d.id}>
                <input
                  type="checkbox"
                  checked={ids.includes(d.id)}
                  onChange={(e) => setIds(e.target.checked ? [...ids, d.id] : ids.filter((x) => x !== d.id))}
                />
                {d.name}
              </label>
            ))}
          </div>
        </fieldset>
        <footer className="form__actions">
          <button type="button" className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" disabled={ids.length === 0}>
            {group ? 'Save room' : 'Create room'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function Rooms({ snapshot }: { snapshot: Snapshot }) {
  const [editing, setEditing] = useState<Group | 'new' | null>(null);
  const canCreate = snapshot.devices.length > 0;
  return (
    <>
      <PageHead title="Rooms" hint="A room is a set of devices you control together.">
        {canCreate && (
          <button type="button" className="btn btn--primary" onClick={() => setEditing('new')}>
            New room
          </button>
        )}
      </PageHead>
      {snapshot.groups.length === 0 ? (
        <Empty title="No rooms yet">
          {canCreate ? 'Group a few devices so one fader moves them all.' : 'Add a device first, then group devices into rooms.'}
        </Empty>
      ) : (
        <div className="grid grid--wide">
          {snapshot.groups.map((g) => (
            <RoomCard key={g.id} group={g} snapshot={snapshot} onEdit={() => setEditing(g)} />
          ))}
        </div>
      )}
      {editing && <RoomForm group={editing === 'new' ? null : editing} snapshot={snapshot} onClose={() => setEditing(null)} />}
    </>
  );
}
