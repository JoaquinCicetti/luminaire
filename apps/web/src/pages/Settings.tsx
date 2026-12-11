import type { DeviceType, Snapshot } from '@luminaire/core';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { client } from '../client';
import { draftFromDevice } from '../components/DeviceForm';
import type { DeviceDraft } from '../components/DeviceForm';
import { run, toast } from '../store';
import { ConfirmButton, Empty, PageHead } from '../ui';

const TYPE_LABELS: Record<DeviceType, string> = { rgb: 'Colour light', white: 'White light', plug: 'Smart plug' };

function LocationAndTariff({ snapshot }: { snapshot: Snapshot }) {
  const { settings } = snapshot;
  const [latitude, setLatitude] = useState(settings.latitude?.toString() ?? '');
  const [longitude, setLongitude] = useState(settings.longitude?.toString() ?? '');

  const locate = (): void => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLatitude(position.coords.latitude.toFixed(3));
        setLongitude(position.coords.longitude.toFixed(3));
      },
      () => toast('The browser would not share your location. Type the coordinates instead.', 'error'),
    );
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const coordinate = (text: string): number | null => (text.trim() === '' ? null : Number(text));
    void run(
      client.saveSettings({
        latitude: coordinate(latitude),
        longitude: coordinate(longitude),
        tariff: Number(form.get('tariff')),
        currency: String(form.get('currency') ?? '').trim(),
      }),
      'Settings saved',
    );
  };

  return (
    <form className="form panel" onSubmit={submit}>
      <div className="form__row">
        <label className="field">
          <span>Latitude</span>
          <input value={latitude} onChange={(e) => setLatitude(e.target.value)} type="number" step="any" min={-90} max={90} placeholder="-34.6" />
        </label>
        <label className="field">
          <span>Longitude</span>
          <input value={longitude} onChange={(e) => setLongitude(e.target.value)} type="number" step="any" min={-180} max={180} placeholder="-58.38" />
        </label>
      </div>
      <small>Only used to work out sunrise and sunset for schedules. It stays on this computer.</small>
      <div className="form__row">
        <label className="field">
          <span>Electricity price per kWh</span>
          <input name="tariff" type="number" step="any" min={0} defaultValue={settings.tariff} required />
        </label>
        <label className="field">
          <span>Currency symbol</span>
          <input name="currency" defaultValue={settings.currency} maxLength={5} required />
        </label>
      </div>
      <footer className="form__actions">
        {'geolocation' in navigator && (
          <button type="button" className="btn btn--quiet" onClick={locate}>
            Use my location
          </button>
        )}
        <button type="submit" className="btn btn--primary">
          Save settings
        </button>
      </footer>
    </form>
  );
}

export function Settings({ snapshot, onDiscover, onEdit }: { snapshot: Snapshot; onDiscover: () => void; onEdit: (draft: DeviceDraft | null) => void }) {
  return (
    <>
      <PageHead title="Settings">
        <button type="button" className="btn" onClick={onDiscover}>
          Find devices
        </button>
        <button type="button" className="btn btn--primary" onClick={() => onEdit(null)}>
          Add device
        </button>
      </PageHead>

      <section className="section">
        <h2>Devices</h2>
        {snapshot.devices.length === 0 ? (
          <Empty title="No devices configured">Find devices on your network, or add one with its ID and local key.</Empty>
        ) : (
          <div className="tablewrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Address</th>
                  <th>Protocol</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {snapshot.devices.map((d) => (
                  <tr key={d.id}>
                    <td>
                      <strong>{d.name}</strong>
                      <small>{d.id}</small>
                    </td>
                    <td>
                      {TYPE_LABELS[d.type]}
                      {d.suggestedType && (
                        <small className="warn">
                          Looks like a {TYPE_LABELS[d.suggestedType].toLowerCase()}.{' '}
                          <button
                            type="button"
                            className="link"
                            onClick={() => void run(client.saveDevice({ id: d.id, type: d.suggestedType ?? undefined }), 'Type changed')}
                          >
                            Change type
                          </button>
                        </small>
                      )}
                    </td>
                    <td>{d.ip || 'Found automatically'}</td>
                    <td>{d.version}</td>
                    <td>
                      <span className={`status status--${!d.hasKey ? 'warn' : d.online ? 'ok' : 'off'}`}>
                        {!d.hasKey ? 'Needs key' : d.online ? 'Online' : 'Offline'}
                      </span>
                      {d.hasKey && !d.online && d.error && <small>{d.error}</small>}
                    </td>
                    <td className="table__actions">
                      <button type="button" className="btn btn--quiet" onClick={() => onEdit(draftFromDevice(d))}>
                        Edit
                      </button>
                      <ConfirmButton label="Remove" confirm="Remove device?" onConfirm={() => void run(client.deleteDevice(d.id), `${d.name} removed`)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="section">
        <h2>Location and electricity price</h2>
        <LocationAndTariff snapshot={snapshot} />
      </section>
    </>
  );
}
