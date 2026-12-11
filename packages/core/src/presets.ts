import type { Hsv, Look, Preset } from './types.js';

const colour = (h: number, s: number, v: number): Look => ({ on: true, color: { h, s, v } satisfies Hsv });
const white = (brightness: number, temperature: number): Look => ({ on: true, brightness, temperature });

/**
 * Built-in scenes. Each palette is dealt across the target lights in order,
 * so a preset works on one bulb or twenty.
 */
export const PRESETS: Preset[] = [
  {
    id: 'sunset',
    name: 'Sunset',
    description: 'Amber, coral and a touch of rose',
    palette: [colour(18, 92, 85), colour(32, 85, 80), colour(345, 70, 70), colour(8, 95, 75)],
  },
  {
    id: 'movie',
    name: 'Movie night',
    description: 'Low violet bias light that keeps the screen in charge',
    palette: [colour(255, 80, 22), colour(275, 75, 18), colour(230, 85, 20)],
  },
  { id: 'focus', name: 'Focus', description: 'Bright, cool white for work', palette: [white(100, 85)] },
  { id: 'reading', name: 'Reading', description: 'Comfortable neutral-warm white', palette: [white(85, 35)] },
  { id: 'candlelight', name: 'Candlelight', description: 'Soft and very warm', palette: [white(30, 0)] },
  { id: 'nightlight', name: 'Night light', description: 'A faint ember, easy on sleepy eyes', palette: [colour(16, 100, 8)] },
  {
    id: 'ocean',
    name: 'Ocean',
    description: 'Teal through deep blue',
    palette: [colour(190, 90, 80), colour(212, 88, 72), colour(172, 72, 78), colour(228, 80, 65)],
  },
  {
    id: 'forest',
    name: 'Forest',
    description: 'Moss, fern and filtered sunlight',
    palette: [colour(125, 80, 70), colour(95, 78, 75), colour(150, 70, 60), colour(60, 65, 80)],
  },
  {
    id: 'party',
    name: 'Party',
    description: 'Saturated primaries, every light its own colour',
    palette: [colour(300, 100, 100), colour(180, 100, 100), colour(55, 100, 100), colour(0, 100, 100), colour(260, 100, 100)],
  },
];
