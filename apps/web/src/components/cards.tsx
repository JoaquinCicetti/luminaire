// The two device cards: a light with its faders, and a plug with its meter.

import { hsvToHex } from '@luminaire/core';
import type { Command, Device, LightState, PlugState } from '@luminaire/core';
import type { CSSProperties } from 'react';
import { client } from '../client';
import { formatDuration, formatWatts, lampColour } from '../format';
import { run, useStore } from '../store';
import { Fader, Icon, Segmented, Switch, useLive } from '../ui';

const HUE_TRACK = 'linear-gradient(90deg,#ff4d4d,#ffd24d,#6dff4d,#4dffd2,#4d8bff,#b84dff,#ff4d8b,#ff4d4d)';
const TEMPERATURE_TRACK = 'linear-gradient(90deg,#ffb25c,#fff1dc,#cde2ff)';
const DEFAULT_COLOUR = { h: 28, s: 85 };

const send = (id: string, command: Command): void => void run(client.command([id], command));

/** Why a device cannot be controlled right now, in the user's terms. */
function statusLine(device: Device, effectName: string | null): string {
  if (!device.hasKey) return 'Needs its local key';
  if (!device.online) return device.error ? `Offline: ${device.error}` : 'Connecting';
  if (effectName) return `Running ${effectName}`;
  return device.ip || 'Online';
}

function useEffectName(device: Device): string | null {
  return useStore((s) => {
    const effect = s.snapshot?.effects.find((e) => e.id === device.effectId);
    return effect ? (s.snapshot?.effectCatalog.find((c) => c.kind === effect.kind)?.name ?? null) : null;
  });
}

function Orb({ device, plug }: { device: Device; plug?: boolean }) {
  const on = Boolean(device.online && device.state?.on);
  return (
    <button
      type="button"
      className={`orb${on ? ' is-on' : ''}${plug ? ' orb--plug' : ''}`}
      aria-pressed={on}
      aria-label={`${device.name}: turn ${on ? 'off' : 'on'}`}
      disabled={!device.hasKey}
      onClick={() => send(device.id, { type: 'power', on: !on })}
    >
      <Icon name={plug ? 'energy' : 'power'} size={20} />
    </button>
  );
}

const temperatureWord = (t: number): string => (t < 30 ? 'Warm' : t < 65 ? 'Neutral' : 'Cool');

function LightControls({ device, state }: { device: Device; state: LightState }) {
  const colour = state.color ?? { ...DEFAULT_COLOUR, v: state.brightness };
  const inColour = device.type === 'rgb' && state.mode === 'colour';

  const [brightness, setBrightness] = useLive(state.brightness, (value) => send(device.id, { type: 'brightness', value }));
  const [temperature, setTemperature] = useLive(state.temperature, (value) => send(device.id, { type: 'temperature', value }));
  // Hue and saturation travel together so a drag on one never resets the other.
  const [hs, setHs] = useLive({ h: colour.h, s: colour.s }, ({ h, s }) => send(device.id, { type: 'color', h, s }));

  return (
    <div className="card__controls">
      <Fader label="Brightness" value={brightness} onChange={setBrightness} />
      {device.type === 'rgb' && (
        <Segmented
          label="Light mode"
          value={inColour ? 'colour' : 'white'}
          options={[
            { value: 'white', label: 'White' },
            { value: 'colour', label: 'Colour' },
          ]}
          onChange={(mode) =>
            send(
              device.id,
              mode === 'colour' ? { type: 'color', h: colour.h, s: colour.s || DEFAULT_COLOUR.s } : { type: 'temperature', value: state.temperature },
            )
          }
        />
      )}
      {inColour ? (
        <>
          <Fader label="Hue" value={hs.h} max={360} track={HUE_TRACK} display={`${Math.round(hs.h)}°`} onChange={(h) => setHs({ ...hs, h })} />
          <Fader
            label="Saturation"
            value={hs.s}
            track={`linear-gradient(90deg,#f4f1ea,${hsvToHex({ h: hs.h, s: 100, v: 100 })})`}
            onChange={(s) => setHs({ ...hs, s })}
          />
        </>
      ) : (
        <Fader label="Temperature" value={temperature} track={TEMPERATURE_TRACK} display={temperatureWord(temperature)} onChange={setTemperature} />
      )}
    </div>
  );
}

export function LightCard({ device }: { device: Device }) {
  const effectName = useEffectName(device);
  const state = device.state?.kind === 'light' ? device.state : null;
  const lit = Boolean(device.online && state?.on);
  return (
    <article
      className={`card card--light${lit ? ' is-lit' : ''}${device.online ? '' : ' is-offline'}`}
      style={{ '--lamp': lampColour(device) } as CSSProperties}
    >
      <header className="card__head">
        <Orb device={device} />
        <div className="card__title">
          <h3>{device.name}</h3>
          <p>{statusLine(device, effectName)}</p>
        </div>
      </header>
      {state && device.online ? (
        <LightControls device={device} state={state} />
      ) : (
        <p className="card__note">
          {device.hasKey ? 'Controls appear once the light answers on the network.' : 'Add the 16-character local key in Settings to control this light.'}
        </p>
      )}
    </article>
  );
}

const COUNTDOWNS = [
  { seconds: 900, label: '15 min' },
  { seconds: 1800, label: '30 min' },
  { seconds: 3600, label: '1 hour' },
  { seconds: 7200, label: '2 hours' },
];

function PlugControls({ device, state }: { device: Device; state: PlugState }) {
  const counting = (state.countdown ?? 0) > 0;
  return (
    <div className="card__controls">
      <div className="meter">
        <span className="meter__watts">{formatWatts(state.power)}</span>
        {state.voltage != null && (
          <span className="meter__detail">
            {state.voltage.toFixed(0)} V, {((state.current ?? 0) / 1000).toFixed(2)} A
          </span>
        )}
      </div>
      {state.outlets.length > 1 && (
        <ul className="outlets">
          {state.outlets.map((on, index) => (
            <li key={index}>
              <span>Outlet {index + 1}</span>
              <Switch
                on={on}
                label={`${device.name} outlet ${index + 1}`}
                onChange={(next) => send(device.id, { type: 'power', on: next, outlet: index + 1 })}
              />
            </li>
          ))}
        </ul>
      )}
      {state.countdown != null &&
        (counting ? (
          <div className="countdown">
            <Icon name="timer" size={16} />
            <span>
              Switches {state.outlets[0] ? 'off' : 'on'} in {formatDuration(state.countdown ?? 0)}
            </span>
            <button type="button" className="btn btn--quiet" onClick={() => send(device.id, { type: 'countdown', seconds: 0 })}>
              Cancel
            </button>
          </div>
        ) : (
          <label className="field field--inline">
            <span>Switch {state.outlets[0] ? 'off' : 'on'} in</span>
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) send(device.id, { type: 'countdown', seconds: Number(e.target.value) });
              }}
            >
              <option value="">No timer</option>
              {COUNTDOWNS.map((c) => (
                <option key={c.seconds} value={c.seconds}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
        ))}
    </div>
  );
}

export function PlugCard({ device }: { device: Device }) {
  const state = device.state?.kind === 'plug' ? device.state : null;
  const lit = Boolean(device.online && state?.on);
  return (
    <article
      className={`card card--plug${lit ? ' is-lit' : ''}${device.online ? '' : ' is-offline'}`}
      style={{ '--lamp': lampColour(device) } as CSSProperties}
    >
      <header className="card__head">
        <Orb device={device} plug />
        <div className="card__title">
          <h3>{device.name}</h3>
          <p>{statusLine(device, null)}</p>
        </div>
      </header>
      {state && device.online ? (
        <PlugControls device={device} state={state} />
      ) : (
        <p className="card__note">
          {device.hasKey ? 'Controls appear once the plug answers on the network.' : 'Add the 16-character local key in Settings to control this plug.'}
        </p>
      )}
    </article>
  );
}
