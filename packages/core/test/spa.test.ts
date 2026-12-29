import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { checkMap, explore, launchBrowser, parseScreen, report, scan, validate, type ExploredControl, type ExploreResult, type Project, type Screen } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve, type FixtureServer } from './serve.ts';

let browser: Browser;
let server: FixtureServer;
let app: Project;
let result: ExploreResult;
beforeAll(async () => {
  [browser, server] = await Promise.all([
    launchBrowser(),
    serve('spa-app', (request, response) => {
      if (!request.url!.startsWith('/api/')) return false;
      response.end('ok');
      return true;
    }),
  ]);
  app = project(join(fixtureDir('spa-app'), 'uiatlas'), {
    baseUrl: server.origin,
    source: ['..'],
    roles: { admin: { query: { role: 'admin' } }, viewer: { query: { role: 'viewer' } } },
    writes: 'allow',
    reset: { method: 'POST', path: '/api/reset' },
  });
  result = await explore(app, { browser });
}, 60_000);
afterAll(() => Promise.all([browser.close(), server.close()]));

const byId = (id: string): ExploredControl => result.controls.find((c) => c.id === id)!;

describe('a single-page app with a shared header, lazy routes and custom lists', () => {
  test('records every control once, on the screen that shows it', () => {
    expect(result.controls.map((c) => `${c.id} ${c.kind}`).sort()).toEqual([
      'home.help button',
      'home.rename button',
      'layout.home link',
      'layout.menu.log-out menuitem',
      'layout.orders link',
      'layout.unnamed-1 button',
      'orders.archive button',
      'orders.clear-filter button',
      'orders.customer combobox',
      'orders.edit-cost button',
      'orders.help button',
      'orders.save button',
      'orders.status combobox',
    ]);
    expect(result.screens.map((s) => s.path)).toEqual(['/', '/orders']);
  });

  test('keeps one control for the shared layout, whatever the user is called', () => {
    expect(byId('layout.orders')).toMatchObject({ screen: 'home', alsoOn: ['orders'], roles: ['admin', 'viewer'] });
    expect(byId('layout.unnamed-1')).toMatchObject({ name: null, samples: ['Ada Admin ▾', 'Bo Viewer ▾'], locator: expect.any(String) });
    expect(byId('layout.menu.log-out').roles).toEqual(['admin', 'viewer']);
  });

  test('chooses from a custom list as from a native one', () => {
    expect(byId('orders.clear-filter').reach).toEqual([{ goto: '/orders' }, { select: 'orders.status', option: 'Open' }]);
    expect(JSON.stringify(result.controls)).not.toContain('Bruno');
  });

  test('reports an address that changes without its page, and records nothing for it', () => {
    expect(result.failures).toEqual(['goto /, click home.rename: the address changed to /renamed but the page stayed the same']);
  });

  test('resets at the start and only after something was written', () => {
    const resets = server.log.filter((line) => line === 'POST /api/reset').length;
    const saves = server.log.filter((line) => line === 'POST /api/orders').length;
    expect(saves).toBeGreaterThan(0);
    expect(resets).toBeGreaterThan(1);
    expect(resets).toBeLessThanOrEqual(1 + saves);
  });

  test('writes screens that pass the checks, and flows run on them', async () => {
    const screens = report(app, await scan(app), result).screens;
    const parsed = screens.map((screen) => parseScreen(JSON.stringify(screen), `${screen.id}.json`));
    expect(parsed.every((p) => p.ok)).toBe(true);
    expect(checkMap({ screens: parsed.map((p) => (p as { value: Screen }).value), flows: [] })).toEqual([]);

    const dir = await mkdtemp(join(tmpdir(), 'uiatlas-spa-'));
    await mkdir(join(dir, 'screens'));
    await mkdir(join(dir, 'flows'));
    for (const screen of screens) await writeFile(join(dir, 'screens', `${screen.id}.json`), JSON.stringify(screen));
    const flow = {
      version: '1',
      id: 'filter',
      goal: 'Filter orders',
      role: 'viewer',
      status: 'draft',
      start: '/',
      steps: [{ click: 'layout.orders' }, { select: 'orders.status', option: 'Done' }, { click: 'layout.unnamed-1' }],
      expect: { visible: 'layout.menu.log-out' },
    };
    await writeFile(join(dir, 'flows', 'filter.json'), JSON.stringify(flow));
    const validation = await validate({ ...app, dir }, { browser });
    await rm(dir, { recursive: true, force: true });
    expect(validation.text).toContain('PASS filter');
  });
});

describe('checkMap', () => {
  test('knows the screens a control says it is also on', () => {
    const control = { id: 'home.a', kind: 'button' as const, name: 'A', roles: ['user'], origin: 'observed' as const, alsoOn: ['nowhere'] };
    const problems = checkMap({ screens: [{ version: '1', id: 'home', path: '/', title: 'Home', controls: [control] }], flows: [] });
    expect(problems.map((p) => p.message)).toEqual(['The control "home.a" says it is also on the screen "nowhere", which does not exist.']);
  });
});
