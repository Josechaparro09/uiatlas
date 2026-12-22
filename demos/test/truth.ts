import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseFlow, parseScreen, type Control, type ParseResult } from '../../packages/core/src/index.ts';

export interface AnswerEntry {
  id: string;
  screen: string;
  kind: Control['kind'];
  name: string | null;
  roles: string[];
  status: 'reachable' | 'plan-only' | 'dead-code';
  how: string;
}

const read = (file: string) => readFileSync(fileURLToPath(new URL(`../truth/${file}`, import.meta.url)), 'utf8');

function load<T>(parse: (text: string, file: string) => ParseResult<T>, file: string): T {
  const result = parse(read(file), file);
  if (!result.ok) throw new Error(JSON.stringify(result.problems, null, 2));
  return result.value;
}

export const answerKey = JSON.parse(read('controls.json')) as AnswerEntry[];
export const screens = ['users', 'reports', 'settings'].map((id) => load(parseScreen, `screens/${id}.json`));
export const flows = ['users.create', 'users.deactivate'].map((id) => load(parseFlow, `flows/${id}.json`));
