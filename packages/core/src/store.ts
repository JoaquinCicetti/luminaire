/** Key-value persistence. Backed by JSON files on the server, memory in the demo. */
export interface Store {
  load<T>(key: string, fallback: T): Promise<T>;
  save<T>(key: string, value: T): Promise<void>;
}

export class MemoryStore implements Store {
  private readonly data = new Map<string, string>();

  constructor(seed: Record<string, unknown> = {}) {
    for (const [key, value] of Object.entries(seed)) this.data.set(key, JSON.stringify(value));
  }

  async load<T>(key: string, fallback: T): Promise<T> {
    const raw = this.data.get(key);
    return raw === undefined ? fallback : (JSON.parse(raw) as T);
  }

  async save<T>(key: string, value: T): Promise<void> {
    this.data.set(key, JSON.stringify(value));
  }
}
