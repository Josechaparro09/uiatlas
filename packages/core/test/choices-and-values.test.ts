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

const ride = async (values: Record<string, unknown>) => {
  const server = await serve('refusals-app');
  const config = { baseUrl: server.origin, routes: ['/toggle.html'], values };
  const result = await explore(project(join(fixtureDir('refusals-app'), 'uiatlas'), config), { browser });
  await server.close();
  return result.controls.map((control) => control.name);
};

test('a choice made with toggle buttons is made before the form is sent', async () => {
  expect(await ride({})).toEqual(expect.arrayContaining([expect.stringMatching(/^Pass of .+, .+, .+/)]));
}, 60_000);

test('a screen is given its own values, and those of every screen where it has none', async () => {
  const names = await ride({ 'Rider name': 'Ana Roe', Shift: 'Morning', '/toggle.html': { Direction: 'Return only', Shift: 'Evening' } });
  expect(names).toContain('Pass of Ana Roe, Return only, Evening');
}, 60_000);

test('a check that asks which radio of a group is chosen is told, by what the group is called', async () => {
  const server = await serve('refusals-app');
  const config = { baseUrl: server.origin, routes: ['/load.html'], source: ['../load.tsx'] };
  const result = await explore(project(join(fixtureDir('refusals-app'), 'uiatlas'), config), { browser });
  await server.close();
  expect(result.controls.map((control) => control.name)).toContain('Print slot');
}, 60_000);

test('a form that took no values says what became of the checks of its source', async () => {
  const server = await serve('refusals-app');
  const config = { baseUrl: server.origin, routes: ['/locked.html'], source: ['../locked.tsx'] };
  const result = await explore(project(join(fixtureDir('refusals-app'), 'uiatlas'), config), { browser });
  await server.close();
  expect(result.rejected?.[0]?.checks).toContain('"Voucher code": a value passes them');
  expect(result.rejected?.[0]?.checks).toContain('"Holder name": none found');
}, 60_000);
