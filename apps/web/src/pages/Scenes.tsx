import type { Scene, Snapshot } from '@luminaire/core';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { client } from '../client';
import { lookColour } from '../format';
import { run, toast } from '../store';
import { ConfirmButton, Empty, Modal, PageHead, TargetPicker } from '../ui';
import { gradient } from './Dashboard';

function SaveSceneForm({ snapshot, onClose }: { snapshot: Snapshot; onClose: () => void }) {
  const [targets, setTargets] = useState(['all']);
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    const saved = await run(client.captureScene({ name, targets }), `Saved "${name}"`);
    if (saved) onClose();
  };
  return (
    <Modal title="Save a scene" onClose={onClose}>
      <form className="form" onSubmit={(e) => void submit(e)}>
        <p className="modal__text">Stores what the chosen devices are doing right now, so you can bring it back with one press.</p>
        <label className="field">
          <span>Name</span>
          <input name="name" placeholder="Dinner" required maxLength={60} autoFocus />
        </label>
        <div className="field">
          <span>Include</span>
          <TargetPicker snapshot={snapshot} value={targets} onChange={setTargets} />
        </div>
        <footer className="form__actions">
          <button type="button" className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary">
            Save scene
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function ImportSceneForm({ onClose }: { onClose: () => void }) {
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    let parsed: { name?: unknown; entries?: unknown };
    try {
      parsed = JSON.parse(String(new FormData(event.currentTarget).get('json') ?? '')) as typeof parsed;
    } catch {
      toast('That is not valid JSON', 'error');
      return;
    }
    // Drop the id so an import never overwrites an existing scene.
    const saved = await run(client.saveScene({ name: parsed.name, entries: parsed.entries } as Parameters<typeof client.saveScene>[0]), 'Scene imported');
    if (saved) onClose();
  };
  return (
    <Modal title="Import a scene" onClose={onClose}>
      <form className="form" onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>Scene JSON</span>
          <textarea name="json" rows={8} placeholder='{ "name": "Dinner", "entries": [ ... ] }' required />
          <small>Only entries for devices that exist here are kept.</small>
        </label>
        <footer className="form__actions">
          <button type="button" className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary">
            Import scene
          </button>
        </footer>
      </form>
    </Modal>
  );
}

async function exportScene(scene: Scene): Promise<void> {
  const json = JSON.stringify({ name: scene.name, entries: scene.entries }, null, 2);
  try {
    await navigator.clipboard.writeText(json);
    toast('Scene copied to the clipboard as JSON');
  } catch {
    toast('The browser blocked clipboard access', 'error');
  }
}

export function Scenes({ snapshot }: { snapshot: Snapshot }) {
  const [targets, setTargets] = useState(['lights']);
  const [dialog, setDialog] = useState<'save' | 'import' | null>(null);
  const hasLights = snapshot.devices.some((d) => d.type !== 'plug');
  return (
    <>
      <PageHead title="Scenes" hint="Ready-made looks, and snapshots of your own.">
        <button type="button" className="btn" onClick={() => setDialog('import')}>
          Import
        </button>
        <button type="button" className="btn btn--primary" disabled={snapshot.devices.length === 0} onClick={() => setDialog('save')}>
          Save current state
        </button>
      </PageHead>

      <section className="section">
        <h2>Your scenes</h2>
        {snapshot.scenes.length === 0 ? (
          <Empty title="Nothing saved yet">Set your lights and plugs the way you like them, then save the moment as a scene.</Empty>
        ) : (
          <div className="grid">
            {snapshot.scenes.map((scene) => (
              <article key={scene.id} className="card card--scene">
                <div className="swatches">
                  {scene.entries.map((entry) => (
                    <span
                      key={entry.deviceId}
                      style={{ background: lookColour(entry.look) }}
                      title={snapshot.devices.find((d) => d.id === entry.deviceId)?.name}
                    />
                  ))}
                </div>
                <h3>{scene.name}</h3>
                <p>
                  {scene.entries.length} device{scene.entries.length === 1 ? '' : 's'}, {scene.entries.filter((e) => e.look.on).length} on
                </p>
                <footer className="card__foot">
                  <button type="button" className="btn btn--primary" onClick={() => void run(client.applyScene(scene.id), `Applied "${scene.name}"`)}>
                    Apply
                  </button>
                  <button type="button" className="btn btn--quiet" onClick={() => void exportScene(scene)}>
                    Copy JSON
                  </button>
                  <ConfirmButton label="Delete" confirm="Delete scene?" onConfirm={() => void run(client.deleteScene(scene.id), 'Scene deleted')} />
                </footer>
              </article>
            ))}
          </div>
        )}
      </section>

      {hasLights && (
        <section className="section">
          <h2>Presets</h2>
          <div className="field">
            <span>Apply to</span>
            <TargetPicker snapshot={snapshot} value={targets} onChange={setTargets} lightsOnly />
          </div>
          <div className="grid">
            {snapshot.presets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="card card--preset"
                onClick={() => void run(client.applyPreset(preset.id, targets), `Applied ${preset.name}`)}
              >
                <span className="card--preset__gel" style={{ background: gradient(preset) }} />
                <h3>{preset.name}</h3>
                <p>{preset.description}</p>
              </button>
            ))}
          </div>
        </section>
      )}

      {dialog === 'save' && <SaveSceneForm snapshot={snapshot} onClose={() => setDialog(null)} />}
      {dialog === 'import' && <ImportSceneForm onClose={() => setDialog(null)} />}
    </>
  );
}
