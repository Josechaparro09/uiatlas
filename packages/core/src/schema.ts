import { z } from 'zod';

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*)*$/;

export const isId = (value: string) => ID_PATTERN.test(value);

const version = z.literal('1');
const id = z.string().regex(ID_PATTERN);
const text = z.string().min(1);
const path = z.string().regex(/^\//);

const effect = z.enum(['read', 'write']).optional();
const instruction = text.optional();
// A text that the row or card of a repeated control must contain, which says which one is meant.
const row = text.optional();
// One expected text, or several that must all hold.
const texts = z.union([text, z.array(text).min(1)]).optional();

export const stepSchemas = {
  goto: z.strictObject({ goto: path, instruction }),
  click: z.strictObject({ click: id, row, effect, instruction }),
  fill: z.strictObject({ fill: id, example: z.string(), row, effect, instruction }),
  select: z.strictObject({ select: id, option: text, row, effect, instruction }),
  waitFor: z.strictObject({ waitFor: id, row, instruction }),
};

export const stepSchema = z.union([
  stepSchemas.goto,
  stepSchemas.click,
  stepSchemas.fill,
  stepSchemas.select,
  stepSchemas.waitFor,
]);

// What shows that the task worked: all of those given must hold. "still" is what the task must leave as
// it was. "row" narrows "visible", "text" and "still" to one row or card; "gone" is always about the whole page.
const expected = z.strictObject({ visible: id.optional(), row, text: texts, gone: texts, still: texts });
const fitsRow = ({ visible, row, text, still }: z.infer<typeof expected>) => row === undefined || (visible ?? text ?? still) !== undefined;

// Another place where the result must show. It only looks, so none of its steps may change data.
const check = z
  .strictObject({
    goto: path,
    steps: z.array(stepSchema).min(1).optional(),
    expect: expected.refine((value) => (value.visible ?? value.text ?? value.gone ?? value.still) !== undefined && fitsRow(value)),
  })
  .superRefine(({ steps = [] }, context) => {
    steps.forEach((step, index) => {
      if (!('effect' in step) || step.effect !== 'write') return;
      const message = `has "effect": "write", but a check only looks. Move what changes data to the "steps" of the flow.`;
      context.addIssue({ code: 'custom', path: ['steps', index, 'effect'], params: { said: true }, message });
    });
  });

export const flowSchema = z.strictObject({
  version,
  id,
  goal: text,
  role: text,
  status: z.enum(['draft', 'approved']),
  start: path,
  steps: z.array(stepSchema).min(1),
  expect: expected.refine((value) => (value.visible ?? value.text ?? value.gone) !== undefined && fitsRow(value)),
  checks: z.array(check).min(1).optional(),
});

const controlSchema = z.strictObject({
  id,
  kind: z.enum(['button', 'link', 'textbox', 'checkbox', 'combobox', 'menuitem', 'date', 'other']),
  name: text.nullable(),
  // Instead of a name, for one that holds data, such as "Actions for {customer}".
  pattern: text.optional(),
  // Other names it goes by, such as the one with the mark of a required field.
  aliases: z.array(text).optional(),
  roles: z.array(text).min(1),
  origin: z.enum(['observed', 'inferred', 'confirmed']),
  description: text.optional(),
  // Other screens that show this same control, such as those sharing a header.
  alsoOn: z.array(id).optional(),
  // The id comes from a data-guide attribute in the app.
  guide: z.boolean().optional(),
  // A limit cut the exploration, so roles beyond those listed may use it too.
  rolesIncomplete: z.boolean().optional(),
  reach: z.array(stepSchema).optional(),
  // Where to find a control that has no fixed name.
  locator: text.optional(),
  source: z.strictObject({ file: text, line: z.number().int().min(1) }).optional(),
});

export const screenSchema = z.strictObject({
  version,
  id,
  path,
  // For a path with ":id", the address of one record.
  example: path.optional(),
  title: text,
  controls: z.array(controlSchema),
});

// What a person or an assistant adds to what "report" finds.
export const notesSchema = z.strictObject({
  version,
  controls: z.record(z.string(), z.strictObject({ id: id.optional(), description: text.optional() })).default({}),
  unreached: z
    .array(z.strictObject({ file: text, kind: controlSchema.shape.kind, name: text.nullable(), nameExpression: text.optional(), reason: text }))
    .default([]),
});

export type Notes = z.output<typeof notesSchema>;
export type Screen = z.infer<typeof screenSchema>;
export type Control = z.infer<typeof controlSchema>;
export type Flow = z.infer<typeof flowSchema>;
export type Step = z.infer<typeof stepSchema>;
export type Expected = Flow['expect'];
export type Check = NonNullable<Flow['checks']>[number];
