import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { explore, launchBrowser } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve } from './serve.ts';

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
});
afterAll(() => browser.close());

const run = async (route: string) => {
  const server = await serve('values-app');
  const result = await explore(project(join(fixtureDir('values-app'), 'uiatlas'), { baseUrl: server.origin, routes: [route] }), { browser });
  await server.close();
  return result;
};

test('what darkens the page behind a dialog is not a control', async () => {
  const result = await run('/backdrop.html');
  expect(result.controls.map((c) => `${c.kind} ${c.name}`).sort()).toEqual(['button Add lesson', 'button Save']);
  expect(result.failures).toEqual([]);
}, 60_000);

test('a day that a field empties itself over is given year first', async () => {
  const result = await run('/written.html');
  expect(result.controls.map((c) => c.name)).toContain('Print card');
}, 60_000);

test('a field that one value brought up is listed though the accepted value hides it', async () => {
  const result = await run('/revealed.html');
  const names = result.controls.map((c) => c.name);
  expect(names).toContain('Print ticket');
  expect(names).toContain('Reason for a small room');
  expect(result.failures).toEqual([]);
}, 60_000);

test('a list that cannot be typed into is not typed into, though it offers nothing', async () => {
  const result = await run('/readonly.html');
  expect(result.controls.map((c) => c.name)).toContain('Print slip');
  expect(result.failures).toEqual([]);
}, 60_000);
