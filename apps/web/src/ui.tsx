// Shared interface pieces.

import type { Snapshot } from '@luminaire/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useStore } from './store';

const ICONS = {
  home: 'M4 11.5 12 5l8 6.5V20h-5.5v-5h-5v5H4z',
  rooms: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  scenes:
    'M12 3a9 9 0 1 0 9 9c0-1.2-1-2-2.2-2H16a2 2 0 0 1-2-2V5.2C14 4 13.200 3 12 3zM7.500 12a1.200 1.200 0 1 1 0-2.400 1.200 1.200 0 0 1 0 2.400zM9.500 8a1.200 1.200 0 1 1 0-2.400 1.200 1.200 0 0 1 0 2.400z',
  effects: 'M12 2l2.200 6.300L20.500 10l-6.300 1.800L12 18l-2.200-6.200L3.500 10l6.300-1.700zM19 15l.9 2.100L22 18l-2.100.9L19 21l-.9-2.100L16 18l2.100-.9z',
  schedules: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm.8 4v4.700l3.400 2-.8 1.300-4.100-2.400V7z',
  energy: 'M13 2 5 13.500h5.500L9.500 22 18 10h-5.500z',
  settings: 'M4 7h9M17 7h3M4 12h3M11 12h9M4 17h11M19 17h1M15 5v4M9 10v4M17 15v4',
  power: 'M12 3v9M6.600 6.600a8 8 0 1 0 10.800 0',
  plus: 'M12 5v14M5 12h14',
  search: 'M10.500 4a6.500 6.500 0 1 0 4 11.600l4.400 4.400 1.100-1.100-4.400-4.400A6.500 6.500 0 0 0 10.500 4z',
  close: 'M6 6l12 12M18 6 6 18',
  radar: 'M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5M12 12l6-6',
  stop: 'M7 7h10v10H7z',
  timer: 'M9 2h6M12 6a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm0 3.500V14l3 2',
} as const;

const STROKED = new Set<IconName>(['settings', 'power', 'plus', 'close', 'radar', 'timer']);

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const stroked = STROKED.has(name);
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fillRule="evenodd"
      fill={stroked ? 'none' : 'currentColor'}
      stroke={stroked ? 'currentColor' : 'none'}
      strokeWidth={stroked ? 2 : 0}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

/**
 * A control value that follows the server but belongs to the user while they
 * are dragging. Sends are throttled, and the last value always goes out.
 */
export function useLive<T>(server: T, send: (value: T) => void, intervalMs = 180): [T, (value: T) => void] {
  const [local, setLocal] = useState<{ value: T } | null>(null);
  const sendRef = useRef(send);
  sendRef.current = send;
  const pending = useRef<{ value: T } | null>(null);
  const lastSent = useRef(0);
  const sendTimer = useRef<ReturnType<typeof setTimeout>>();
  const releaseTimer = useRef<ReturnType<typeof setTimeout>>();

  useEffect(
    () => () => {
      clearTimeout(sendTimer.current);
      clearTimeout(releaseTimer.current);
    },
    [],
  );

  const change = useCallback(
    (value: T) => {
      setLocal({ value });
      pending.current = { value };
      clearTimeout(sendTimer.current);
      sendTimer.current = setTimeout(
        () => {
          lastSent.current = Date.now();
          if (pending.current) sendRef.current(pending.current.value);
          pending.current = null;
        },
        Math.max(0, intervalMs - (Date.now() - lastSent.current)),
      );
      // Hand the control back to the server's value once the user lets go.
      clearTimeout(releaseTimer.current);
      releaseTimer.current = setTimeout(() => setLocal(null), 1600);
    },
    [intervalMs],
  );

  return [local ? local.value : server, change];
}

interface FaderProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  /** CSS background for the track. */
  track?: string;
  display?: string;
  disabled?: boolean;
}

export function Fader({ label, value, onChange, min = 0, max = 100, track, display, disabled }: FaderProps) {
  const fill = ((value - min) / (max - min)) * 100;
  return (
    <label className="fader">
      <span className="fader__head">
        <span>{label}</span>
        <span className="fader__value">{display ?? `${Math.round(value)}%`}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{ '--fill': `${fill}%`, ...(track ? { '--track': track } : {}) } as CSSProperties}
        className={track ? 'has-track' : undefined}
      />
    </label>
  );
}

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="switch" disabled={disabled} onClick={() => onChange(!on)}>
      <span className="switch__knob" />
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Native <dialog>: focus trapping, Escape and the backdrop come for free. */
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`modal${wide ? ' modal--wide' : ''}`}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="modal__inner">
        <header className="modal__head">
          <h2>{title}</h2>
          <button type="button" className="iconbtn" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Empty({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}

export function PageHead({ title, hint, children }: { title: string; hint?: string; children?: ReactNode }) {
  return (
    <header className="pagehead">
      <div>
        <h1>{title}</h1>
        {hint && <p>{hint}</p>}
      </div>
      {children && <div className="pagehead__actions">{children}</div>}
    </header>
  );
}

/** Asks once more before doing something that cannot be undone. */
export function ConfirmButton({ label, confirm, onConfirm }: { label: string; confirm: string; onConfirm: () => void }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      className={`btn btn--quiet${armed ? ' btn--danger' : ''}`}
      onClick={() => {
        if (armed) onConfirm();
        setArmed(!armed);
      }}
    >
      {armed ? confirm : label}
    </button>
  );
}

/** Choose what an action applies to: everything, a room, or single devices. */
export function TargetPicker({
  snapshot,
  value,
  onChange,
  lightsOnly,
}: {
  snapshot: Snapshot;
  value: string[];
  onChange: (targets: string[]) => void;
  lightsOnly?: boolean;
}) {
  const broad = lightsOnly ? 'lights' : 'all';
  const devices = snapshot.devices.filter((d) => !lightsOnly || d.type !== 'plug');
  const toggle = (target: string): void => {
    if (target === broad) return onChange([broad]);
    const rest = value.filter((t) => t !== broad);
    const next = rest.includes(target) ? rest.filter((t) => t !== target) : [...rest, target];
    onChange(next.length ? next : [broad]);
  };
  const chip = (target: string, label: string) => (
    <button key={target} type="button" className="chip" aria-pressed={value.includes(target)} onClick={() => toggle(target)}>
      {label}
    </button>
  );
  return (
    <div className="chips" role="group" aria-label="Applies to">
      {chip(broad, lightsOnly ? 'All lights' : 'Everything')}
      {snapshot.groups.map((g) => chip(`group:${g.id}`, g.name))}
      {devices.map((d) => chip(d.id, d.name))}
    </div>
  );
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast--${t.kind}`}>
          {t.message}
        </div>
      ))}
    </div>
  );
}
