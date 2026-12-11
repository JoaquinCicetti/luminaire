import type { EffectInfo, Snapshot } from '@luminaire/core';
import { useState } from 'react';
import { client } from '../client';
import { run } from '../store';
import { Empty, Fader, PageHead, TargetPicker } from '../ui';

const DURATIONS = [1, 5, 10, 20, 30, 45];

export function Effects({ snapshot }: { snapshot: Snapshot }) {
  const [targets, setTargets] = useState(['lights']);
  const [speed, setSpeed] = useState(50);
  const [durationMin, setDurationMin] = useState(20);
  const hasLights = snapshot.devices.some((d) => d.type !== 'plug');
  const info = (kind: string): EffectInfo | undefined => snapshot.effectCatalog.find((e) => e.kind === kind);

  if (!hasLights) {
    return (
      <>
        <PageHead title="Effects" />
        <Empty title="Effects need a light">Add a light and its animations show up here.</Empty>
      </>
    );
  }

  return (
    <>
      <PageHead title="Effects" hint="Animations that run until you stop them or touch the light.">
        {snapshot.effects.length > 0 && (
          <button type="button" className="btn" onClick={() => void run(client.stopAllEffects(), 'Effects stopped')}>
            Stop all
          </button>
        )}
      </PageHead>

      {snapshot.effects.length > 0 && (
        <section className="section">
          <h2>Running now</h2>
          <ul className="rows">
            {snapshot.effects.map((effect) => (
              <li key={effect.id} className="row">
                <div className="row__main">
                  <strong>{info(effect.kind)?.name ?? effect.kind}</strong>
                  <span>
                    {effect.deviceIds.map((id) => snapshot.devices.find((d) => d.id === id)?.name ?? id).join(', ')}
                    {effect.durationMin ? `. Takes ${effect.durationMin} min` : ''}
                  </span>
                </div>
                <button type="button" className="btn" onClick={() => void run(client.stopEffect(effect.id))}>
                  Stop
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="section">
        <h2>Start an effect</h2>
        <div className="panel panel--controls">
          <div className="field">
            <span>Lights</span>
            <TargetPicker snapshot={snapshot} value={targets} onChange={setTargets} lightsOnly />
          </div>
          <Fader label="Speed" value={speed} min={1} onChange={setSpeed} display={speed < 34 ? 'Slow' : speed < 67 ? 'Medium' : 'Fast'} />
        </div>
        <div className="grid">
          {snapshot.effectCatalog.map((effect) => (
            <article key={effect.kind} className="card card--effect">
              <div className="swatches swatches--bar">
                {effect.swatches.map((colour) => (
                  <span key={colour} style={{ background: colour }} />
                ))}
              </div>
              <h3>{effect.name}</h3>
              <p>{effect.description}</p>
              <footer className="card__foot">
                {effect.finite && (
                  <label className="field field--inline">
                    <span>Over</span>
                    <select value={durationMin} onChange={(e) => setDurationMin(Number(e.target.value))}>
                      {DURATIONS.map((m) => (
                        <option key={m} value={m}>
                          {m} min
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() =>
                    void run(
                      client.startEffect({ kind: effect.kind, targets, speed, durationMin: effect.finite ? durationMin : undefined }),
                      `${effect.name} started`,
                    )
                  }
                >
                  Start
                </button>
              </footer>
            </article>
          ))}
        </div>
      </section>
    </>
  );
}
