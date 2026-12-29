// Reads the screens and flows of a map folder.
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { UserError, type Project } from './config.ts';
import { parseFlow, parseNotes, parseScreen, type ParseResult } from './parse.ts';
import type { Flow, Notes, Screen } from './schema.ts';
import type { Problem } from './source.ts';

export interface MapFiles {
  screens: Screen[];
  // "name" is the file name without ".json"; "value" is missing when the file has problems.
  flows: { name: string; file: string; value?: Flow }[];
  screenProblems: Problem[];
  flowProblems: Problem[];
}

async function readFolder<T>(folder: string, parse: (text: string, file: string) => ParseResult<T>) {
  const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  return Promise.all(
    names
      .filter((name) => name.endsWith('.json'))
      .sort()
      .map(async (name) => {
        const file = join(folder, name);
        return { name: basename(name, '.json'), file, result: parse(await readFile(file, 'utf8'), file) };
      }),
  );
}

// notes.json is optional, but a faulty one is never skipped.
export async function readNotes(project: Project): Promise<Notes | undefined> {
  const file = join(project.dir, 'notes.json');
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw new UserError(`Cannot read ${file}.`);
  }
  const parsed = parseNotes(text, file);
  if (!parsed.ok) throw new UserError(parsed.problems.map((p) => `${p.file}:${p.line}:${p.column} ${p.message}`).join('\n'));
  return parsed.value;
}

// Controls that only showed when a state was forced, as the last report listed them.
export interface Unreached {
  id: string;
  screen: string;
  kind: string;
  name: string;
  roles: string[];
}

export async function readForced(dir: string): Promise<Unreached[]> {
  return readFile(join(dir, 'coverage.json'), 'utf8')
    .then((text) => (JSON.parse(text) as { forced?: Unreached[] }).forced ?? [])
    .catch(() => []);
}

export async function readMap(dir: string): Promise<MapFiles> {
  const [screens, flows] = await Promise.all([readFolder(join(dir, 'screens'), parseScreen), readFolder(join(dir, 'flows'), parseFlow)]);
  return {
    screens: screens.flatMap(({ result }) => (result.ok ? [result.value] : [])),
    flows: flows.map(({ name, file, result }) => (result.ok ? { name, file, value: result.value } : { name, file })),
    screenProblems: screens.flatMap(({ result }) => (result.ok ? [] : result.problems)),
    flowProblems: flows.flatMap(({ result }) => (result.ok ? [] : result.problems)),
  };
}
