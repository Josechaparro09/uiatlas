import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { parseFile, type ParseResult } from './parse.ts';

const path = z.string().regex(/^\//);
const origin = z.string().refine((value) => URL.canParse(value) && /^https?:$/.test(new URL(value).protocol));
const positive = z.number().int().min(1);

const roleSchema = z.strictObject({
  query: z.record(z.string(), z.string()).optional(),
  storageState: z.string().min(1).optional(),
});

export const configSchema = z.strictObject({
  version: z.literal('1'),
  baseUrl: origin,
  allow: z.array(origin),
  source: z.array(z.string().min(1)).default([]),
  routes: z.array(path).min(1).default(['/']),
  roles: z
    .record(z.string().min(1), roleSchema)
    .refine((roles) => Object.keys(roles).length > 0)
    .default({ user: {} }),
  writes: z.enum(['block', 'allow']).default('block'),
  reset: z.strictObject({ method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']), path }).optional(),
  // What to type or choose in a field, by its id or label, instead of an invented value. Under a
  // path, such as "/orders/new", the ones of that screen alone, which come before the others.
  values: z
    .record(z.string(), z.union([z.string(), z.record(z.string(), z.string())]))
    .superRefine((values, context) => {
      for (const [key, value] of Object.entries(values)) {
        if (typeof value === 'string' || key.startsWith('/')) continue;
        context.addIssue({ code: 'custom', path: [key], params: { said: true }, message: `"${key}" holds values of its own: only a screen does, named by a path that starts with "/".` });
      }
    })
    .default({}),
  components: z.record(z.string(), z.enum(['button', 'link', 'textbox', 'checkbox', 'combobox', 'menuitem', 'date', 'other'])).default({}),
  limits: z
    .strictObject({
      actions: positive.default(800),
      depth: positive.default(6),
      seconds: z.number().positive().default(1800),
      // For each role, the states forced to find what no move showed; 0 turns it off.
      forceTries: z.number().int().nonnegative().default(0),
      forceSeconds: z.number().positive().default(60),
    })
    .prefault({}),
  browser: z.enum(['chrome', 'msedge', 'chromium']).optional(),
  // "live" goes on from where a page is instead of starting every path in a fresh one.
  engine: z.enum(['live', 'replay']).default('replay'),
});

export type Config = z.output<typeof configSchema>;
// A config together with the folder that holds it; relative paths in it start there.
export type Project = Config & { dir: string };

export function parseConfig(text: string, file: string): ParseResult<Config> {
  return parseFile(configSchema, 'config', text, file);
}

export async function loadConfig(dir: string): Promise<Project> {
  const file = join(dir, 'config.json');
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    throw new UserError(`Cannot read ${file}. Create it, or point --dir at the folder that holds config.json.`);
  }
  const parsed = parseConfig(text.replace(/^\uFEFF/, ''), file);
  if (!parsed.ok) {
    throw new UserError(parsed.problems.map((p) => `${p.file}:${p.line}:${p.column} ${p.message}`).join('\n'));
  }
  return { ...parsed.value, dir: resolve(dir) };
}

// A problem the user can fix: shown as its message, without a stack trace.
export class UserError extends Error {
  override name = 'UserError';
}
