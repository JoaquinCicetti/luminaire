// Luminaire server entry point.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Luminaire, createDemo } from '@luminaire/core';
import { createApp } from './app.js';
import { discover } from './discovery.js';
import { FileStore } from './file-store.js';
import { log, logError, paint } from './log.js';
import { CONFIG_DIR, DATA_DIR, ROOT, WEB_DIR } from './paths.js';
import { TuyaDriver } from './tuya-driver.js';

const envFile = join(ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const demo = process.argv.includes('--demo') || process.env.DEMO === '1';
const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '127.0.0.1';
const token = process.env.API_TOKEN || undefined;
const loopbackOnly = host === '127.0.0.1' || host === 'localhost' || host === '::1';

async function main(): Promise<void> {
  const luminaire = demo
    ? await createDemo({ log })
    : await Luminaire.create({
        store: new FileStore(CONFIG_DIR, DATA_DIR),
        driverFactory: (config) => new TuyaDriver(config),
        discover: () => discover(),
        log,
      });

  const app = createApp(luminaire, { token, loopbackOnly, webDir: WEB_DIR });
  const server = app.listen(port, host, () => {
    const shownHost = loopbackOnly ? 'localhost' : host;
    console.log(`\n${paint.yellow('● Luminaire')} on ${paint.cyan(`http://${shownHost}:${port}`)}${demo ? paint.dim('  (demo: simulated devices)') : ''}`);
    if (!loopbackOnly && !token) {
      console.log(paint.yellow('  ! Listening beyond this machine without API_TOKEN: anyone on the network can control your devices.'));
    }
    const devices = luminaire.listDevices();
    if (devices.length === 0) log('no devices configured yet: open the dashboard and press Discover, or run `npm run setup`');
    else log(`${devices.length} device(s): ${devices.map((d) => `${d.name}${d.hasKey ? '' : ' (no key)'}`).join(', ')}`);
    luminaire.start();
  });
  server.on('error', (err: NodeJS.ErrnoException) => {
    logError(err.code === 'EADDRINUSE' ? `port ${port} is already in use; set PORT to another one` : err.message);
    process.exit(1);
  });

  let closing = false;
  const shutdown = (): void => {
    if (closing) return;
    closing = true;
    server.closeAllConnections();
    server.close();
    void luminaire.stop().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err: unknown) => {
  logError(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
