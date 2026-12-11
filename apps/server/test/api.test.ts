import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Luminaire, createDemo, simDriverFactory } from '@luminaire/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { AppOptions } from '../src/app.js';
import { FileStore } from '../src/file-store.js';

let server: Server | undefined;
let luminaire: Luminaire | undefined;
let base = '';

async function serve(app: Luminaire, options: Partial<AppOptions> = {}): Promise<void> {
  luminaire = app;
  server = createApp(app, { loopbackOnly: true, quiet: true, ...options }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server!.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const call = (path: string, init: RequestInit = {}): Promise<Response> =>
  fetch(`${base}/api${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...init.headers } });

afterEach(async () => {
  server?.closeAllConnections();
  server?.close();
  await luminaire?.stop();
  server = luminaire = undefined;
});

describe('HTTP API', () => {
  it('serves a snapshot without secrets', async () => {
    await serve(await createDemo());
    const response = await call('/snapshot');
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(JSON.parse(body).devices).toHaveLength(9);
    expect(body).not.toMatch(/"key"/);
  });

  it('runs a command and returns per-device results', async () => {
    await serve(await createDemo());
    const response = await call('/command', { method: 'POST', body: JSON.stringify({ targets: ['demo-sofa'], command: { type: 'power', on: false } }) });
    expect(await response.json()).toEqual({ results: [{ id: 'demo-sofa', ok: true }] });
  });

  it('maps errors to status codes', async () => {
    await serve(await createDemo());
    expect((await call('/command', { method: 'POST', body: JSON.stringify({ targets: ['all'], command: { type: 'warp' } }) })).status).toBe(400);
    expect((await call('/command', { method: 'POST', body: '{nope' })).status).toBe(400);
    expect((await call('/devices/ghost', { method: 'DELETE' })).status).toBe(404);
    expect((await call('/nothing')).status).toBe(404);
  });

  it('refuses requests from other websites and rebinding hosts', async () => {
    await serve(await createDemo());
    expect((await call('/snapshot', { headers: { Origin: 'https://evil.example' } })).status).toBe(403);
    expect((await call('/snapshot', { headers: { Origin: base } })).status).toBe(200);
    // fetch() will not let a caller set Host, so speak HTTP directly.
    const { request } = await import('node:http');
    const status = await new Promise<number>((resolve) => {
      request(`${base}/api/snapshot`, { headers: { Host: 'evil.example' } }, (res) => resolve(res.statusCode ?? 0)).end();
    });
    expect(status).toBe(403);
  });

  it('enforces the API token when one is configured', async () => {
    await serve(await createDemo(), { token: 'sesame' });
    expect((await call('/snapshot')).status).toBe(401);
    expect((await call('/snapshot', { headers: { Authorization: 'Bearer wrong!' } })).status).toBe(401);
    expect((await call('/snapshot', { headers: { Authorization: 'Bearer sesame' } })).status).toBe(200);
    expect((await call('/snapshot?token=sesame')).status).toBe(200);
  });

  it('streams a snapshot, then device updates', async () => {
    await serve(await createDemo());
    const response = await call('/events');
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    const first = await reader.read();
    expect(first.value).toContain('"type":"snapshot"');
    await call('/command', { method: 'POST', body: JSON.stringify({ targets: ['demo-desk'], command: { type: 'brightness', value: 3 } }) });
    let seen = '';
    while (!seen.includes('"type":"device"')) seen += (await reader.read()).value ?? '';
    expect(seen).toContain('demo-desk');
    await reader.cancel();
  });

  it('persists devices to disk with the key, and never returns it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'luminaire-'));
    try {
      const store = new FileStore(join(dir, 'config'), join(dir, 'data'));
      await serve(await Luminaire.create({ store, driverFactory: simDriverFactory({}, { latency: [0, 0] }) }));
      const key = 'k'.repeat(16);
      const response = await call('/devices', { method: 'POST', body: JSON.stringify({ id: 'lamp', name: 'Lamp', ip: '10.0.0.2', key }) });
      expect(await response.text()).not.toContain(key);
      const saved = JSON.parse(await readFile(join(dir, 'config', 'devices.json'), 'utf8'));
      expect(saved).toEqual([{ id: 'lamp', name: 'Lamp', ip: '10.0.0.2', key, version: '3.3', type: 'rgb' }]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
