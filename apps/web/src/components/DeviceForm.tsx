// Add/edit a device, and the LAN discovery dialog that feeds it.

import { DEVICE_TYPES, PROTOCOL_VERSIONS } from '@luminaire/core';
import type { Device, DeviceInput, DiscoveredDevice, DeviceType, Snapshot } from '@luminaire/core';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { client } from '../client';
import { run } from '../store';
import { Modal } from '../ui';

const TYPE_LABELS: Record<DeviceType, string> = { rgb: 'Colour light', white: 'White light', plug: 'Smart plug' };

export interface DeviceDraft {
  id: string;
  name?: string;
  ip?: string;
  version?: string;
  type?: DeviceType;
  /** True when editing a stored device (the id is fixed, the key may stay). */
  existing?: boolean;
  hasKey?: boolean;
}

export const draftFromDevice = (d: Device): DeviceDraft => ({
  id: d.id,
  name: d.name,
  ip: d.ip,
  version: d.version,
  type: d.type,
  existing: true,
  hasKey: d.hasKey,
});

export function DeviceForm({ draft, demo, onClose }: { draft: DeviceDraft | null; demo: boolean; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string): string => String(form.get(name) ?? '').trim();
    const input: DeviceInput = { id: text('id'), name: text('name'), ip: text('ip'), version: text('version'), type: text('type') };
    if (text('key')) input.key = text('key');
    setBusy(true);
    const saved = await run(client.saveDevice(input), draft?.existing ? 'Device saved' : 'Device added');
    setBusy(false);
    if (saved) onClose();
  };
  return (
    <Modal title={draft?.existing ? 'Edit device' : 'Add device'} onClose={onClose}>
      <form className="form" onSubmit={(e) => void submit(e)}>
        <label className="field">
          <span>Name</span>
          <input name="name" defaultValue={draft?.name ?? ''} placeholder="Living room lamp" required maxLength={60} autoFocus />
        </label>
        <label className="field">
          <span>Device ID</span>
          <input name="id" defaultValue={draft?.id ?? ''} readOnly={draft?.existing} placeholder="bf1234567890abcdef" required />
        </label>
        <div className="form__row">
          <label className="field">
            <span>IP address</span>
            <input name="ip" defaultValue={draft?.ip ?? ''} placeholder="192.168.1.42" inputMode="decimal" />
          </label>
          <label className="field">
            <span>Protocol</span>
            <select name="version" defaultValue={draft?.version ?? '3.3'}>
              {PROTOCOL_VERSIONS.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="field">
          <span>Type</span>
          <select name="type" defaultValue={draft?.type ?? 'rgb'}>
            {DEVICE_TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        {!demo && (
          <label className="field">
            <span>Local key</span>
            <input
              name="key"
              type="password"
              autoComplete="off"
              minLength={16}
              maxLength={16}
              placeholder={draft?.hasKey ? 'Saved. Type a new key to replace it' : '16 characters'}
            />
            <small>
              {draft?.hasKey
                ? 'The stored key is never shown again. Leave this empty to keep it.'
                : 'You can add the key later, but the device cannot be controlled without it. The README explains where to find it.'}
            </small>
          </label>
        )}
        <footer className="form__actions">
          <button type="button" className="btn btn--quiet" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" disabled={busy}>
            {draft?.existing ? 'Save device' : 'Add device'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export function DiscoverDialog({ snapshot, onClose, onAdd }: { snapshot: Snapshot; onClose: () => void; onAdd: (draft: DeviceDraft) => void }) {
  const [found, setFound] = useState<DiscoveredDevice[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    client.discover().then(
      (devices) => !cancelled && setFound(devices),
      (err: unknown) => !cancelled && setFailed(err instanceof Error ? err.message : 'Discovery failed'),
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Modal title="Find devices on your network" onClose={onClose}>
      {failed ? (
        <p className="modal__text">{failed}</p>
      ) : !found ? (
        <div className="scanning">
          <span className="scanning__ring" />
          <p>Listening for device broadcasts. This takes about six seconds.</p>
        </div>
      ) : found.length === 0 ? (
        <p className="modal__text">
          Nothing was heard. Check that the devices are powered and on the same Wi-Fi network as this computer, and that no guest or IoT isolation separates
          them.
        </p>
      ) : (
        <ul className="found">
          {found.map((f) => {
            const known = snapshot.devices.find((d) => d.id === f.id);
            const moved = known && f.ip && known.ip !== f.ip;
            return (
              <li key={f.id}>
                <div>
                  <strong>{known?.name ?? f.id}</strong>
                  <span>
                    {f.ip ?? 'unknown address'}, protocol {f.version ?? 'unknown'}
                  </span>
                </div>
                {!known ? (
                  <button type="button" className="btn btn--primary" onClick={() => onAdd({ id: f.id, ip: f.ip ?? '', version: f.version ?? '3.3' })}>
                    Add
                  </button>
                ) : moved ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void run(client.saveDevice({ id: known.id, ip: f.ip ?? '' }), `${known.name} now at ${f.ip}`)}
                  >
                    Use new address
                  </button>
                ) : (
                  <span className="tag">Already added</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <footer className="form__actions">
        <button type="button" className="btn btn--quiet" onClick={onClose}>
          Close
        </button>
      </footer>
    </Modal>
  );
}
