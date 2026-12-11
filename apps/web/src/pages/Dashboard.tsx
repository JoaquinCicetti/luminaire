import type { Preset, Snapshot } from '@luminaire/core';
import { useState } from 'react';
import { client } from '../client';
import { LightCard, PlugCard } from '../components/cards';
import { formatWatts, lookColour } from '../format';
import { run } from '../store';
import { Empty, Icon, PageHead } from '../ui';

export function PresetStrip({ presets, targets }: { presets: Preset[]; targets: string[] }) {
  return (
    <div className="gels" role="group" aria-label="Presets">
      {presets.map((preset) => (
        <button key={preset.id} type="button" className="gel" title={preset.description} onClick={() => void run(client.applyPreset(preset.id, targets))}>
          <span className="gel__swatch" style={{ background: gradient(preset) }} />
          {preset.name}
        </button>
      ))}
    </div>
  );
}

export function gradient(preset: Preset): string {
  const colours = preset.palette.map(lookColour);
  return colours.length === 1 ? colours[0]! : `linear-gradient(120deg, ${colours.join(', ')})`;
}

export function Dashboard({ snapshot, onDiscover, onAdd }: { snapshot: Snapshot; onDiscover: () => void; onAdd: () => void }) {
  const [room, setRoom] = useState<string | null>(null);
  const group = snapshot.groups.find((g) => g.id === room) ?? null;
  const devices = group ? snapshot.devices.filter((d) => group.deviceIds.includes(d.id)) : snapshot.devices;
  const lights = devices.filter((d) => d.type !== 'plug');
  const plugs = devices.filter((d) => d.type === 'plug');
  const scope = group ? [`group:${group.id}`] : ['all'];

  if (snapshot.devices.length === 0) {
    return (
      <>
        <PageHead title="Home" />
        <Empty
          title="No devices yet"
          action={
            <div className="empty__actions">
              <button type="button" className="btn btn--primary" onClick={onDiscover}>
                Find devices
              </button>
              <button type="button" className="btn" onClick={onAdd}>
                Add one by hand
              </button>
            </div>
          }
        >
          Luminaire can listen on your network for Tuya lights and plugs, or you can enter a device's details yourself.
        </Empty>
      </>
    );
  }

  const lightsOn = lights.filter((d) => d.online && d.state?.on).length;
  const watts = plugs.reduce((total, d) => total + (d.online && d.state?.kind === 'plug' ? (d.state.power ?? 0) : 0), 0);
  const summary = [
    lights.length ? `${lightsOn} of ${lights.length} lights on` : null,
    plugs.some((d) => d.state?.kind === 'plug' && d.state.power != null) ? `plugs drawing ${formatWatts(watts)}` : null,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <>
      <PageHead title={group?.name ?? 'Home'} hint={summary}>
        <button type="button" className="btn" onClick={() => void run(client.command(scope, { type: 'power', on: true }))}>
          All on
        </button>
        <button type="button" className="btn" onClick={() => void run(client.command(scope, { type: 'power', on: false }))}>
          All off
        </button>
      </PageHead>

      {snapshot.groups.length > 0 && (
        <div className="chips" role="group" aria-label="Room">
          <button type="button" className="chip" aria-pressed={!group} onClick={() => setRoom(null)}>
            Whole home
          </button>
          {snapshot.groups.map((g) => (
            <button key={g.id} type="button" className="chip" aria-pressed={g.id === group?.id} onClick={() => setRoom(g.id)}>
              {g.name}
            </button>
          ))}
        </div>
      )}

      {snapshot.effects.length > 0 && (
        <div className="banner">
          <Icon name="effects" />
          <span>
            {snapshot.effects
              .map(
                (e) =>
                  `${snapshot.effectCatalog.find((c) => c.kind === e.kind)?.name ?? e.kind} on ${e.deviceIds.length} light${e.deviceIds.length === 1 ? '' : 's'}`,
              )
              .join(', ')}
          </span>
          <button type="button" className="btn btn--quiet" onClick={() => void run(client.stopAllEffects())}>
            Stop
          </button>
        </div>
      )}

      {lights.length > 0 && (
        <section className="section">
          <h2>Lights</h2>
          <PresetStrip presets={snapshot.presets} targets={group ? scope : ['lights']} />
          <div className="grid">
            {lights.map((d) => (
              <LightCard key={d.id} device={d} />
            ))}
          </div>
        </section>
      )}

      {plugs.length > 0 && (
        <section className="section">
          <h2>Plugs</h2>
          <div className="grid">
            {plugs.map((d) => (
              <PlugCard key={d.id} device={d} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}
