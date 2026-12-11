// A small external store: one snapshot of the server's state, kept current by
// the event stream, plus transient UI state (toasts, connection).

import type { CommandResult, Device, LuminaireEvent, Snapshot } from '@luminaire/core';
import { useSyncExternalStore } from 'react';
import { ApiError, client } from './client';

export interface Toast {
  id: number;
  kind: 'ok' | 'error';
  message: string;
}

interface State {
  snapshot: Snapshot | null;
  connected: boolean;
  toasts: Toast[];
}

let state: State = { snapshot: null, connected: false, toasts: [] };
const listeners = new Set<() => void>();

function set(patch: Partial<State>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

const subscribeStore = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export function useStore<T>(select: (state: State) => T): T {
  return useSyncExternalStore(subscribeStore, () => select(state));
}

function onEvent(event: LuminaireEvent): void {
  if (event.type === 'snapshot') {
    set({ snapshot: event.snapshot });
  } else if (state.snapshot) {
    const devices = state.snapshot.devices.map((d): Device => (d.id === event.device.id ? event.device : d));
    set({ snapshot: { ...state.snapshot, devices } });
  }
}

/** Open the live stream. Returns a function that closes it. */
export function connect(): () => void {
  return client.subscribe(onEvent, (connected) => set({ connected }));
}

let toastId = 0;
const TOAST_MS = 4200;

export function toast(message: string, kind: Toast['kind'] = 'ok'): void {
  const id = ++toastId;
  set({ toasts: [...state.toasts.slice(-3), { id, kind, message }] });
  setTimeout(() => set({ toasts: state.toasts.filter((t) => t.id !== id) }), TOAST_MS);
}

const deviceName = (id: string): string => state.snapshot?.devices.find((d) => d.id === id)?.name ?? id;

/** Turn per-device results into at most one error toast. Returns true if all succeeded. */
export function reportResults(results: CommandResult[]): boolean {
  const failed = results.filter((r) => !r.ok);
  if (failed.length === 0) return true;
  const first = failed[0]!;
  toast(
    failed.length === 1
      ? `${deviceName(first.id)}: ${first.error ?? 'did not respond'}`
      : `${failed.length} of ${results.length} devices did not respond (${failed.map((r) => deviceName(r.id)).join(', ')})`,
    'error',
  );
  return false;
}

/**
 * Run an action and surface its outcome: failures always toast, success
 * toasts only when a message is given. Resolves to undefined on failure.
 */
export async function run<T>(action: Promise<T>, done?: string): Promise<T | undefined> {
  try {
    const result = await action;
    const ok = Array.isArray(result) ? reportResults(result as CommandResult[]) : true;
    if (ok && done) toast(done);
    return result;
  } catch (err) {
    toast(err instanceof ApiError || err instanceof Error ? err.message : 'Something went wrong', 'error');
    return undefined;
  }
}
