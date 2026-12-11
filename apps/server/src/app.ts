// HTTP surface: a JSON API over the Luminaire facade, a server-sent event
// stream for live updates, and the built dashboard as static files.

import { timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AppError } from '@luminaire/core';
import type { Luminaire } from '@luminaire/core';
import express from 'express';
import type { ErrorRequestHandler, Express, RequestHandler } from 'express';
import { log, logError, paint } from './log.js';

export interface AppOptions {
  /** When set, every API call must present this token. */
  token?: string;
  /** True when the server only listens on loopback. */
  loopbackOnly: boolean;
  /** Directory holding the built dashboard, if it exists. */
  webDir?: string;
  /** Silence request logging (tests). */
  quiet?: boolean;
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const HEARTBEAT_MS = 25_000;

const hostname = (host: string): string => host.replace(/:\d+$/, '').toLowerCase();

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Keep other websites away from the API. A page on the internet can make the
 * browser send requests to localhost; refusing foreign Origins stops that, and
 * checking Host stops DNS-rebinding tricks that disguise such a page as local.
 */
function guard({ token, loopbackOnly }: AppOptions): RequestHandler {
  return (req, res, next) => {
    const host = req.headers.host ?? '';
    if (loopbackOnly && !LOOPBACK_HOSTS.has(hostname(host))) {
      res.status(403).json({ error: 'Unexpected Host header' });
      return;
    }
    const origin = req.headers.origin;
    if (origin && URL.canParse(origin) && new URL(origin).host !== host) {
      res.status(403).json({ error: 'Cross-origin requests are not allowed' });
      return;
    }
    if (token) {
      const header = req.headers.authorization ?? '';
      const presented = header.startsWith('Bearer ') ? header.slice(7) : typeof req.query.token === 'string' ? req.query.token : '';
      if (!sameSecret(presented, token)) {
        res.status(401).json({ error: 'Missing or wrong API token' });
        return;
      }
    }
    next();
  };
}

const requestLog: RequestHandler = (req, res, next) => {
  if (req.path === '/events') return next();
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    const status =
      res.statusCode >= 500
        ? paint.red(String(res.statusCode))
        : res.statusCode >= 400
          ? paint.yellow(String(res.statusCode))
          : paint.green(String(res.statusCode));
    log(`${paint.cyan(req.method)} /api${req.path} ${status} ${ms.toFixed(0)}ms`);
  });
  next();
};

export function createApp(luminaire: Luminaire, options: AppOptions): Express {
  const app = express();
  app.disable('x-powered-by');

  const api = express.Router();
  api.use(guard(options));
  api.use(express.json({ limit: '100kb' }));
  if (!options.quiet) api.use(requestLog);

  api.get('/snapshot', (_req, res) => {
    res.json(luminaire.snapshot());
  });

  api.get('/events', (req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    const send = (event: unknown): boolean => res.write(`data: ${JSON.stringify(event)}\n\n`);
    send({ type: 'snapshot', snapshot: luminaire.snapshot() });
    const unsubscribe = luminaire.subscribe(send);
    const heartbeat = setInterval(() => res.write(': keep-alive\n\n'), HEARTBEAT_MS);
    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  api.post('/command', async (req, res) => {
    res.json({ results: await luminaire.command(req.body?.targets, req.body?.command) });
  });

  api.post('/devices', async (req, res) => {
    res.json({ device: await luminaire.saveDevice(req.body) });
  });
  api.delete('/devices/:id', async (req, res) => {
    await luminaire.deleteDevice(req.params.id);
    res.json({ ok: true });
  });
  api.post('/devices/:id/refresh', async (req, res) => {
    res.json({ device: await luminaire.refreshDevice(req.params.id) });
  });

  api.get('/discover', async (_req, res) => {
    res.json({ found: await luminaire.discover() });
  });

  api.post('/groups', async (req, res) => {
    res.json({ group: await luminaire.saveGroup(req.body) });
  });
  api.delete('/groups/:id', async (req, res) => {
    await luminaire.deleteGroup(req.params.id);
    res.json({ ok: true });
  });

  api.post('/scenes', async (req, res) => {
    res.json({ scene: await luminaire.saveScene(req.body) });
  });
  api.post('/scenes/capture', async (req, res) => {
    res.json({ scene: await luminaire.captureScene(req.body) });
  });
  api.post('/scenes/:id/apply', async (req, res) => {
    res.json({ results: await luminaire.applyScene(req.params.id) });
  });
  api.delete('/scenes/:id', async (req, res) => {
    await luminaire.deleteScene(req.params.id);
    res.json({ ok: true });
  });
  api.post('/presets/:id/apply', async (req, res) => {
    res.json({ results: await luminaire.applyPreset(req.params.id, req.body?.targets) });
  });

  api.post('/effects', (req, res) => {
    res.json({ effect: luminaire.startEffect(req.body) });
  });
  api.delete('/effects', (_req, res) => {
    luminaire.stopAllEffects();
    res.json({ ok: true });
  });
  api.delete('/effects/:id', (req, res) => {
    luminaire.stopEffect(req.params.id);
    res.json({ ok: true });
  });

  api.post('/schedules', async (req, res) => {
    res.json({ schedule: await luminaire.saveSchedule(req.body) });
  });
  api.delete('/schedules/:id', async (req, res) => {
    await luminaire.deleteSchedule(req.params.id);
    res.json({ ok: true });
  });

  api.get('/energy', (_req, res) => {
    res.json(luminaire.energyReport());
  });

  api.put('/settings', async (req, res) => {
    res.json({ settings: await luminaire.saveSettings(req.body) });
  });

  api.use((_req, res) => {
    res.status(404).json({ error: 'No such endpoint' });
  });

  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    if (err instanceof AppError) {
      res.status(err.status).json({ error: err.message, code: err.code });
      return;
    }
    if ((err as { type?: string }).type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Request body is not valid JSON', code: 'validation' });
      return;
    }
    logError(`${req.method} ${req.originalUrl}: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    res.status(500).json({ error: 'Internal error', code: 'internal' });
  };
  api.use(onError);

  app.use('/api', api);

  const webDir = options.webDir;
  if (webDir && existsSync(join(webDir, 'index.html'))) {
    app.use(express.static(webDir));
  } else {
    app.get('/', (_req, res) => {
      res.type('text/plain').send('The dashboard has not been built yet. Run `npm run build`, then restart the server.\n');
    });
  }

  return app;
}
