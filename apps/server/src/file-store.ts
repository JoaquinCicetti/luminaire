// JSON-file persistence. Configuration (which includes device keys) lives in
// config/, generated data in data/. Both directories are git-ignored.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Store } from '@luminaire/core';

const DATA_KEYS = new Set(['energy']);

export class FileStore implements Store {
  /** Per-file write chain, so two saves of the same file cannot interleave. */
  private readonly chains = new Map<string, Promise<void>>();

  constructor(
    private readonly configDir: string,
    private readonly dataDir: string,
  ) {}

  fileFor(key: string): string {
    return join(DATA_KEYS.has(key) ? this.dataDir : this.configDir, `${key}.json`);
  }

  async load<T>(key: string, fallback: T): Promise<T> {
    const file = this.fileFor(key);
    let raw: string;
    try {
      raw = await readFile(file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
      throw err;
    }
    if (!raw.trim()) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch (err) {
      // Refuse to start rather than overwrite a file the user may want to repair.
      throw new Error(`${file} is not valid JSON: ${(err as Error).message}`);
    }
  }

  save<T>(key: string, value: T): Promise<void> {
    const file = this.fileFor(key);
    const write = async (): Promise<void> => {
      await mkdir(dirname(file), { recursive: true });
      // Write-then-rename so a crash mid-write cannot leave a truncated file.
      const temp = `${file}.${process.pid}.tmp`;
      await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      await rename(temp, file);
    };
    const next = (this.chains.get(file) ?? Promise.resolve()).then(write, write);
    this.chains.set(
      file,
      next.catch(() => undefined),
    );
    return next;
  }
}
