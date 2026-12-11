import type { Look, Snapshot } from '@luminaire/core';
import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, IS_STATIC_DEMO, client, httpClient, setToken } from './client';
import { CommandPalette } from './components/CommandPalette';
import { DeviceForm, DiscoverDialog } from './components/DeviceForm';
import type { DeviceDraft } from './components/DeviceForm';
import { Dashboard } from './pages/Dashboard';
import { Effects } from './pages/Effects';
import { Energy } from './pages/Energy';
import { Rooms } from './pages/Rooms';
import { Scenes } from './pages/Scenes';
import { Schedules } from './pages/Schedules';
import { Settings } from './pages/Settings';
import { connect, useStore } from './store';
import { Icon, Toasts } from './ui';
import type { IconName } from './ui';

const PAGES: { id: string; label: string; icon: IconName }[] = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'rooms', label: 'Rooms', icon: 'rooms' },
  { id: 'scenes', label: 'Scenes', icon: 'scenes' },
  { id: 'effects', label: 'Effects', icon: 'effects' },
  { id: 'schedules', label: 'Schedules', icon: 'schedules' },
  { id: 'energy', label: 'Energy', icon: 'energy' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

const pageFromHash = (): string => {
  const id = location.hash.slice(1);
  return PAGES.some((p) => p.id === id) ? id : 'home';
};

const LEGACY_SCENES_KEY = 'tuya-light.scenes';

interface LegacyScene {
  name?: string;
  entries?: { deviceId: string; on?: boolean; brightness?: number | null; temperature?: number | null; color?: Look['color'] | null }[];
}

/** Scenes used to live in this browser's localStorage; move them to the server once. */
async function migrateLegacyScenes(): Promise<void> {
  const raw = localStorage.getItem(LEGACY_SCENES_KEY);
  if (!raw) return;
  try {
    for (const scene of JSON.parse(raw) as LegacyScene[]) {
      if (!scene.name || !scene.entries?.length) continue;
      const entries = scene.entries.map((e) => ({
        deviceId: e.deviceId,
        look: { on: Boolean(e.on), ...(e.color ? { color: e.color } : { brightness: e.brightness ?? undefined, temperature: e.temperature ?? undefined }) },
      }));
      await client.saveScene({ name: scene.name, entries });
    }
    localStorage.removeItem(LEGACY_SCENES_KEY);
  } catch {
    // Leave the old data in place; it is tried again on the next load.
  }
}

function TokenGate() {
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    setToken(String(new FormData(event.currentTarget).get('token') ?? '').trim());
    location.reload();
  };
  return (
    <main className="gate">
      <form className="form panel" onSubmit={submit}>
        <h1>Luminaire</h1>
        <p>This server asks for an access token. It is the API_TOKEN value from the server's .env file.</p>
        <label className="field">
          <span>Access token</span>
          <input name="token" type="password" autoComplete="current-password" required autoFocus />
        </label>
        <button type="submit" className="btn btn--primary">
          Unlock
        </button>
      </form>
    </main>
  );
}

function Shell({ snapshot }: { snapshot: Snapshot }) {
  const connected = useStore((s) => s.connected);
  const [page, setPage] = useState(pageFromHash);
  const [palette, setPalette] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [deviceDraft, setDeviceDraft] = useState<DeviceDraft | null | undefined>(undefined);

  const go = useCallback((id: string) => {
    location.hash = id;
  }, []);

  useEffect(() => {
    const onHash = (): void => setPage(pageFromHash());
    const onKey = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPalette(true);
      }
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const online = snapshot.devices.filter((d) => d.online).length;

  return (
    <div className="shell">
      <nav className="nav" aria-label="Sections">
        <a className="brand" href="#home">
          <span className="brand__lamp" />
          Luminaire
        </a>
        <ul>
          {PAGES.map((p) => (
            <li key={p.id}>
              <a href={`#${p.id}`} aria-current={p.id === page ? 'page' : undefined}>
                <Icon name={p.icon} />
                <span>{p.label}</span>
              </a>
            </li>
          ))}
        </ul>
        <div className="nav__foot">
          <button type="button" className="nav__search" onClick={() => setPalette(true)}>
            <Icon name="search" size={16} />
            <span>Search</span>
            <kbd>{navigator.platform.startsWith('Mac') ? '⌘K' : 'Ctrl K'}</kbd>
          </button>
          <p className={`link-state${connected ? ' is-up' : ''}`}>
            {connected ? `${online} of ${snapshot.devices.length} devices online` : 'Reconnecting to the server'}
          </p>
        </div>
      </nav>

      <main className="main">
        {snapshot.demo && (
          <p className="demo-note">
            Demo with simulated devices{IS_STATIC_DEMO ? ' running in your browser' : ''}. Nothing here touches real hardware, and changes reset on reload.
          </p>
        )}
        {page === 'home' && <Dashboard snapshot={snapshot} onDiscover={() => setDiscovering(true)} onAdd={() => setDeviceDraft(null)} />}
        {page === 'rooms' && <Rooms snapshot={snapshot} />}
        {page === 'scenes' && <Scenes snapshot={snapshot} />}
        {page === 'effects' && <Effects snapshot={snapshot} />}
        {page === 'schedules' && <Schedules snapshot={snapshot} />}
        {page === 'energy' && <Energy snapshot={snapshot} />}
        {page === 'settings' && <Settings snapshot={snapshot} onDiscover={() => setDiscovering(true)} onEdit={setDeviceDraft} />}
      </main>

      {palette && <CommandPalette snapshot={snapshot} pages={PAGES} go={go} onClose={() => setPalette(false)} />}
      {discovering && (
        <DiscoverDialog
          snapshot={snapshot}
          onClose={() => setDiscovering(false)}
          onAdd={(draft) => {
            setDiscovering(false);
            setDeviceDraft(draft);
          }}
        />
      )}
      {deviceDraft !== undefined && <DeviceForm draft={deviceDraft} demo={snapshot.demo} onClose={() => setDeviceDraft(undefined)} />}
    </div>
  );
}

export function App() {
  const snapshot = useStore((s) => s.snapshot);
  const [needsToken, setNeedsToken] = useState(false);

  useEffect(() => {
    let disconnect = (): void => undefined;
    let cancelled = false;
    const start = (): void => {
      if (cancelled) return;
      disconnect = connect();
      void migrateLegacyScenes();
    };
    if (!httpClient) start();
    else {
      // The event stream cannot report a 401, so check access with a plain request first.
      httpClient.probe().then(start, (err: unknown) => {
        if (err instanceof ApiError && err.status === 401) setNeedsToken(true);
        else start();
      });
    }
    return () => {
      cancelled = true;
      disconnect();
    };
  }, []);

  if (needsToken) return <TokenGate />;
  return (
    <>
      {snapshot ? (
        <Shell snapshot={snapshot} />
      ) : (
        <main className="gate">
          <p>Connecting to Luminaire</p>
        </main>
      )}
      <Toasts />
    </>
  );
}
