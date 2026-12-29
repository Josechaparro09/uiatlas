import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { launchBrowser, validate } from '../src/index.ts';
import { project } from './project.ts';
import { serve } from './serve.ts';

const browser = await launchBrowser();
const NAMES = ['Ana Ruiz (C-1)', 'Ana Ruiz Marsh (C-2)', 'Bram Kestrel (C-3)'];
const server = await serve('typeahead-app', ({ url = '' }, response) => {
  if (!url.startsWith('/api/find')) return false;
  const [first] = new URL(url, 'http://app').searchParams.get('q')!.toLowerCase().split(' ');
  setTimeout(() => response.end(JSON.stringify(NAMES.filter((name) => name.toLowerCase().includes(first!)))), 200);
  return true;
});
const dir = await mkdtemp(join(tmpdir(), 'uiatlas-typeahead-'));
afterAll(() => Promise.all([browser.close(), server.close(), rm(dir, { recursive: true, force: true })]));

test('a choice of a list that asks while one types is waited for, and what it had is said', async () => {
  const flow = (id: string, option: string) => ({
    version: '1', id, goal: id, role: 'cashier', status: 'draft', start: '/', steps: [{ select: 'home.customer', option }], expect: { text: `Chosen: ${option}` },
  });
  await mkdir(join(dir, 'screens'));
  await mkdir(join(dir, 'flows'));
  const controls = [{ id: 'home.customer', kind: 'combobox', name: 'Customer', roles: ['cashier'], origin: 'confirmed' }];
  await writeFile(join(dir, 'screens', 'home.json'), JSON.stringify({ version: '1', id: 'home', path: '/', title: 'Find a customer', controls }));
  for (const item of [flow('there', NAMES[1]!), flow('missing', 'Ana Marsh')]) await writeFile(join(dir, 'flows', `${item.id}.json`), JSON.stringify(item));
  const { results } = await validate(project(dir, { baseUrl: server.origin, roles: { cashier: {} } }), { browser, patience: 1500 });
  expect(Object.fromEntries(results.map((result) => [result.id, result.message]))).toEqual({
    there: 'passed (1 step)',
    missing: `step 1, control "home.customer": it has no choice "Ana Marsh"; it has "${NAMES[0]}", "${NAMES[1]}"`,
  });
}, 60_000);
