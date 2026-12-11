// Cmd/Ctrl+K: type to find any device, scene, preset, effect or page.

import type { Snapshot } from '@luminaire/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { client } from '../client';
import { run } from '../store';
import { Icon } from '../ui';

interface Entry {
  id: string;
  label: string;
  hint: string;
  perform: () => void;
}

function buildEntries(snapshot: Snapshot, pages: { id: string; label: string }[], go: (page: string) => void): Entry[] {
  const entries: Entry[] = [
    { id: 'all-off', label: 'Turn everything off', hint: 'Action', perform: () => void run(client.command(['all'], { type: 'power', on: false })) },
    { id: 'all-on', label: 'Turn everything on', hint: 'Action', perform: () => void run(client.command(['all'], { type: 'power', on: true })) },
  ];
  if (snapshot.effects.length) entries.push({ id: 'fx-stop', label: 'Stop all effects', hint: 'Action', perform: () => void run(client.stopAllEffects()) });
  for (const d of snapshot.devices) {
    const on = Boolean(d.online && d.state?.on);
    entries.push({
      id: `dev-${d.id}`,
      label: `Turn ${on ? 'off' : 'on'} ${d.name}`,
      hint: d.type === 'plug' ? 'Plug' : 'Light',
      perform: () => void run(client.command([d.id], { type: 'power', on: !on })),
    });
  }
  for (const g of snapshot.groups) {
    entries.push({
      id: `grp-on-${g.id}`,
      label: `Turn on ${g.name}`,
      hint: 'Room',
      perform: () => void run(client.command([`group:${g.id}`], { type: 'power', on: true })),
    });
    entries.push({
      id: `grp-off-${g.id}`,
      label: `Turn off ${g.name}`,
      hint: 'Room',
      perform: () => void run(client.command([`group:${g.id}`], { type: 'power', on: false })),
    });
  }
  for (const s of snapshot.scenes)
    entries.push({ id: `scn-${s.id}`, label: s.name, hint: 'Scene', perform: () => void run(client.applyScene(s.id), `Applied "${s.name}"`) });
  if (snapshot.devices.some((d) => d.type !== 'plug')) {
    for (const p of snapshot.presets)
      entries.push({ id: `pre-${p.id}`, label: p.name, hint: 'Preset', perform: () => void run(client.applyPreset(p.id, ['lights']), `Applied ${p.name}`) });
    for (const e of snapshot.effectCatalog) {
      entries.push({
        id: `fx-${e.kind}`,
        label: e.name,
        hint: 'Effect',
        perform: () => void run(client.startEffect({ kind: e.kind, targets: ['lights'], speed: 50 }), `${e.name} started`),
      });
    }
  }
  for (const page of pages) entries.push({ id: `go-${page.id}`, label: `Go to ${page.label}`, hint: 'Page', perform: () => go(page.id) });
  return entries;
}

export function CommandPalette({
  snapshot,
  pages,
  go,
  onClose,
}: {
  snapshot: Snapshot;
  pages: { id: string; label: string }[];
  go: (page: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  const entries = useMemo(() => buildEntries(snapshot, pages, go), [snapshot, pages, go]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = entries.filter((e) => words.every((w) => `${e.label} ${e.hint}`.toLowerCase().includes(w))).slice(0, 40);
  const current = Math.min(active, Math.max(0, matches.length - 1));

  useEffect(() => {
    list.current?.children[current]?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  const perform = (entry: Entry | undefined): void => {
    if (!entry) return;
    entry.perform();
    onClose();
  };

  return (
    <dialog
      ref={dialog}
      className="palette"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialog.current) onClose();
      }}
    >
      <div className="palette__search">
        <Icon name="search" />
        <input
          autoFocus
          value={query}
          placeholder="Find a light, scene, effect or page"
          aria-label="Command"
          role="combobox"
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={matches[current] ? `palette-${matches[current].id}` : undefined}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setActive(Math.min(current + 1, matches.length - 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setActive(Math.max(current - 1, 0));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              perform(matches[current]);
            }
          }}
        />
      </div>
      <ul ref={list} id="palette-list" role="listbox" className="palette__list">
        {matches.map((entry, index) => (
          <li
            key={entry.id}
            id={`palette-${entry.id}`}
            role="option"
            aria-selected={index === current}
            onPointerMove={() => setActive(index)}
            onClick={() => perform(entry)}
          >
            <span>{entry.label}</span>
            <em>{entry.hint}</em>
          </li>
        ))}
        {matches.length === 0 && <li className="palette__none">Nothing matches "{query}"</li>}
      </ul>
    </dialog>
  );
}
