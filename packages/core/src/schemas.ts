// Input validation shared by the HTTP API and the in-browser demo.

import { z } from 'zod';
import { EFFECT_KINDS } from './effects.js';
import { ValidationError } from './errors.js';
import { DEVICE_TYPES, PROTOCOL_VERSIONS } from './types.js';
import type { EffectKind } from './types.js';

const id = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[\w.:-]+$/, 'may only contain letters, digits, _ . : -');
const name = z.string().trim().min(1).max(60);
const percent = z.number().finite().min(0).max(100);
const ipv4 = z
  .string()
  .trim()
  .regex(/^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/, 'must be an IPv4 address');
const targets = z.array(id).min(1).max(100);
const dpsValue = z.union([z.boolean(), z.number().finite(), z.string().max(256)]);

const hsv = z.object({ h: z.number().finite().min(0).max(360), s: percent, v: percent });

export const lookSchema = z.object({
  on: z.boolean(),
  brightness: percent.optional(),
  temperature: percent.optional(),
  color: hsv.optional(),
});

export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('power'), on: z.boolean().optional(), outlet: z.number().int().min(1).max(8).optional() }),
  z.object({ type: z.literal('brightness'), value: percent }),
  z.object({ type: z.literal('temperature'), value: percent }),
  z.object({ type: z.literal('color'), h: z.number().finite().min(0).max(360), s: percent, v: percent.optional() }),
  z.object({ type: z.literal('look'), look: lookSchema }),
  z.object({
    type: z.literal('countdown'),
    seconds: z.number().int().min(0).max(86_400),
    outlet: z.number().int().min(1).max(8).optional(),
  }),
  z.object({ type: z.literal('raw'), dps: z.record(z.string().regex(/^\d{1,3}$/), dpsValue) }),
]);

export const deviceInputSchema = z.object({
  id,
  name: name.optional(),
  ip: z.union([ipv4, z.literal('')]).optional(),
  /** Omit or leave empty to keep the stored key. */
  key: z
    .string()
    .trim()
    .refine((k) => k === '' || k.length === 16, 'a Tuya local key is exactly 16 characters')
    .optional(),
  version: z.enum(PROTOCOL_VERSIONS as [string, ...string[]]).optional(),
  type: z.enum(DEVICE_TYPES as [string, ...string[]]).optional(),
});

export const groupInputSchema = z.object({
  id: id.optional(),
  name,
  deviceIds: z.array(id).min(1).max(100),
});

export const sceneInputSchema = z.object({
  id: id.optional(),
  name,
  entries: z
    .array(z.object({ deviceId: id, look: lookSchema }))
    .min(1)
    .max(200),
});

export const captureInputSchema = z.object({ name, targets: targets.optional() });

const effectKind = z.enum(EFFECT_KINDS as [EffectKind, ...EffectKind[]]);

export const effectInputSchema = z.object({
  kind: effectKind,
  targets,
  speed: z.number().int().min(1).max(100).default(50),
  durationMin: z.number().min(1).max(180).optional(),
});

const triggerSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('time'), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be HH:MM') }),
  z.object({ type: z.literal('sun'), event: z.enum(['sunrise', 'sunset']), offsetMin: z.number().int().min(-180).max(180) }),
  z.object({ type: z.literal('once'), at: z.number().int().positive() }),
]);

const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('power'), targets, on: z.boolean() }),
  z.object({ type: z.literal('scene'), sceneId: id }),
  z.object({ type: z.literal('preset'), presetId: id, targets }),
  z.object({
    type: z.literal('effect'),
    kind: effectKind,
    targets,
    speed: z.number().int().min(1).max(100),
    durationMin: z.number().min(1).max(180).optional(),
  }),
  z.object({ type: z.literal('stopEffects') }),
]);

export const scheduleInputSchema = z.object({
  id: id.optional(),
  name,
  enabled: z.boolean().default(true),
  trigger: triggerSchema,
  days: z.array(z.number().int().min(0).max(6)).max(7).default([0, 1, 2, 3, 4, 5, 6]),
  action: actionSchema,
});

export const settingsInputSchema = z.object({
  latitude: z.number().min(-90).max(90).nullable(),
  longitude: z.number().min(-180).max(180).nullable(),
  tariff: z.number().min(0).max(1000),
  currency: z.string().trim().min(1).max(5),
});

export const targetsSchema = targets;

export type DeviceInput = z.input<typeof deviceInputSchema>;
export type GroupInput = z.input<typeof groupInputSchema>;
export type SceneInput = z.input<typeof sceneInputSchema>;
export type CaptureInput = z.input<typeof captureInputSchema>;
export type EffectInput = z.input<typeof effectInputSchema>;
export type ScheduleInput = z.input<typeof scheduleInputSchema>;
export type SettingsInput = z.input<typeof settingsInputSchema>;

/** Parse or throw a ValidationError naming the first offending field. */
export function parse<S extends z.ZodTypeAny>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (result.success) return result.data as z.output<S>;
  const issue = result.error.issues[0];
  const path = issue?.path.join('.');
  throw new ValidationError(`${path ? `${path}: ` : ''}${issue?.message ?? 'Invalid input'}`);
}
