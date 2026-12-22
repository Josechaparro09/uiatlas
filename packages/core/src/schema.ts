import { z } from 'zod';

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*$/;

const version = z.literal('1');
const id = z.string().regex(ID_PATTERN);
const text = z.string().min(1);
const path = z.string().regex(/^\//);

const effect = z.enum(['read', 'write']).optional();
const instruction = text.optional();

export const stepSchemas = {
  goto: z.strictObject({ goto: path, instruction }),
  click: z.strictObject({ click: id, effect, instruction }),
  fill: z.strictObject({ fill: id, example: z.string(), effect, instruction }),
  select: z.strictObject({ select: id, option: text, effect, instruction }),
  waitFor: z.strictObject({ waitFor: id, instruction }),
};

export const stepSchema = z.union([
  stepSchemas.goto,
  stepSchemas.click,
  stepSchemas.fill,
  stepSchemas.select,
  stepSchemas.waitFor,
]);

export const flowSchema = z.strictObject({
  version,
  id,
  goal: text,
  role: text,
  status: z.enum(['draft', 'approved']),
  start: path,
  steps: z.array(stepSchema).min(1),
  expect: z.strictObject({ visible: id }),
});

const controlSchema = z.strictObject({
  id,
  kind: z.enum(['button', 'link', 'textbox', 'checkbox', 'combobox', 'menuitem', 'date', 'other']),
  name: text.nullable(),
  roles: z.array(text).min(1),
  origin: z.enum(['observed', 'inferred', 'confirmed']),
  reach: z.array(stepSchema).optional(),
  // Where to find a control that has no fixed name.
  locator: text.optional(),
  source: z.strictObject({ file: text, line: z.number().int().min(1) }).optional(),
});

export const screenSchema = z.strictObject({
  version,
  id,
  path,
  title: text,
  controls: z.array(controlSchema),
});

export type Screen = z.infer<typeof screenSchema>;
export type Control = z.infer<typeof controlSchema>;
export type Flow = z.infer<typeof flowSchema>;
export type Step = z.infer<typeof stepSchema>;
