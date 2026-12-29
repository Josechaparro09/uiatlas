import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { explore, launchBrowser, report, validate } from '../src/index.ts';
import { shaper } from '../src/explore/paths.ts';
import { routePatterns } from '../src/scan/routes.ts';
import { project } from './project.ts';
import { fixtureDir, serve, type FixtureServer } from './serve.ts';

let browser: Browser;
let server: FixtureServer;
beforeAll(async () => {
  [browser, server] = await Promise.all([launchBrowser(), serve('records-app')]);
});
afterAll(() => Promise.all([browser.close(), server.close()]));

test('reads the routes of the router, and shapes addresses after them', async () => {
  const routes = await routePatterns(join(fixtureDir('routes-app'), 'uiatlas'), ['../src']);
  expect(routes.sort()).toEqual(['/equipment', '/equipment/:code', '/rentals', '/rentals/:rentalId', '/shop', '/shop/:slug']);
  const paths = shaper(routes);
  expect(paths.shape('/equipment/u14')).toBe('/equipment/:id');
  expect(paths.shape('/shop/blue-chair')).toBe('/shop/:id');
  expect(paths.shape('/equipment')).toBe('/equipment');
});

test('does not take the sections of an app for records', () => {
  const paths = shaper();
  paths.learn('/', ['/settings/profile', '/settings/billing', '/equipment', '/rentals']);
  expect(paths.shape('/settings/billing')).toBe('/settings/billing');
});

test('makes one screen of the records of a list, opening one of each state', async () => {
  const app = project(join(fixtureDir('records-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/'], source: [] });
  const result = await explore(app, { browser });
  expect(result.screens.map((s) => [s.id, s.path, s.example])).toEqual([
    ['home', '/', undefined],
    ['tools-detail', '/tools/:id', '/tools/u14'],
  ]);
  expect(result.controls.filter((c) => c.screen === 'tools-detail').map((c) => c.id).sort()).toEqual(['tools-detail.add-note', 'tools-detail.send-to-repair']);
  // Not every record is opened.
  expect(new Set(server.log.filter((line) => line.startsWith('GET /tools/')))).toEqual(new Set(['GET /tools/u14', 'GET /tools/u16']));

  const dir = await mkdtemp(join(tmpdir(), 'uiatlas-records-'));
  await mkdir(join(dir, 'screens'));
  await mkdir(join(dir, 'flows'));
  for (const screen of report(app, { version: '1', files: 0, unreadable: [], controls: [] }, result).screens) {
    await writeFile(join(dir, 'screens', `${screen.id}.json`), JSON.stringify(screen));
  }
  const reach = result.controls.find((c) => c.id === 'tools-detail.send-to-repair')!.reach!;
  const [first, ...rest] = reach;
  const flow = { version: '1', id: 'repair', goal: 'repair', role: 'user', status: 'draft', start: (first as { goto: string }).goto, steps: rest, expect: { visible: 'tools-detail.send-to-repair' } };
  await writeFile(join(dir, 'flows', 'repair.json'), JSON.stringify(flow));
  const validation = await validate({ ...app, dir }, { browser });
  await rm(dir, { recursive: true, force: true });
  expect(validation.text).toContain('PASS repair');
}, 90_000);
