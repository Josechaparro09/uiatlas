import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { launchBrowser, validate, type Validation } from '../src/index.ts';
import { project } from './project.ts';
import { serve, type FixtureServer } from './serve.ts';

let browser: Browser;
let server: FixtureServer;
let dir: string;
let validation: Validation;

const control = (id: string, name: string) => ({ id, kind: 'button', name, roles: ['user'], origin: 'confirmed' });
const flow = (id: string, button: string, expected: object) => ({
  version: '1',
  id,
  goal: id,
  role: 'user',
  status: 'draft',
  start: '/',
  steps: [{ fill: button, example: '2026-12-01' }],
  expect: expected,
});

beforeAll(async () => {
  [browser, server, dir] = await Promise.all([launchBrowser(), serve('date-button-app'), mkdtemp(join(tmpdir(), 'uiatlas-date-'))]);
  await mkdir(join(dir, 'screens'));
  await mkdir(join(dir, 'flows'));
  const screen = { version: '1', id: 'home', path: '/', title: 'Lease', controls: [control('home.start', 'Start date'), control('home.end', 'End date')] };
  await writeFile(join(dir, 'screens', 'home.json'), JSON.stringify(screen));
  for (const item of [flow('start', 'home.start', { text: 'Starts 2026-12-01' }), flow('end', 'home.end', { text: 'Ends' })]) {
    await writeFile(join(dir, 'flows', `${item.id}.json`), JSON.stringify(item));
  }
  validation = await validate(project(dir, { baseUrl: server.origin, roles: { user: {} } }), { browser, patience: 600 });
}, 60_000);
afterAll(() => Promise.all([browser.close(), server.close(), rm(dir, { recursive: true, force: true })]));

const message = (id: string) => validation.results.find((result) => result.id === id)!.message;

test('a date put into a button is picked in the calendar it opens', () => {
  expect(message('start')).toBe('passed (1 step)');
});

test('a button that opens no calendar is said to take no date', () => {
  expect(message('end')).toBe('step 1, control "home.end": cannot be used: it opens no calendar, so a date cannot be put in it');
});
