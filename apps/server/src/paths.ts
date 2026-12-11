import { resolve } from 'node:path';

/** Repository root, three levels up from apps/server/src. */
export const ROOT = resolve(import.meta.dirname, '..', '..', '..');
export const CONFIG_DIR = process.env.LUMINAIRE_CONFIG_DIR ? resolve(process.env.LUMINAIRE_CONFIG_DIR) : resolve(ROOT, 'config');
export const DATA_DIR = process.env.LUMINAIRE_DATA_DIR ? resolve(process.env.LUMINAIRE_DATA_DIR) : resolve(ROOT, 'data');
export const WEB_DIR = resolve(ROOT, 'apps', 'web', 'dist');
