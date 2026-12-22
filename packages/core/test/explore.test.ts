import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { checkMap, explore, launchBrowser, parseScreen, report, scan, type ExploredControl, type ExploreResult, type Project, type Report } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve, type FixtureServer } from './serve.ts';

let browser: Browser;
let tsx: FixtureServer;
let vanilla: FixtureServer;
beforeAll(async () => {
  [browser, tsx, vanilla] = await Promise.all([launchBrowser(), serve('tsx-app'), serve('vanilla-app')]);
  await Promise.all(['/src/main.tsx', '/src/App.tsx', '/src/ui.tsx'].map((path) => fetch(tsx.origin + path)));
});
afterAll(() => Promise.all([browser.close(), tsx.close(), vanilla.close()]));

const run = (server: FixtureServer, config: Record<string, unknown> = {}) =>
  explore(project(fixtureDir('.'), { baseUrl: server.origin, ...config }), { browser });
const byId = (result: ExploreResult, id: string): ExploredControl | undefined => result.controls.find((c) => c.id === id);

describe('explore a TSX app with two roles', () => {
  let app: Project;
  let result: ExploreResult;
  beforeAll(async () => {
    app = project(join(fixtureDir('tsx-app'), 'uiatlas'), {
      baseUrl: tsx.origin,
      source: ['../src', '../index.html'],
      routes: ['/items'],
      roles: { admin: { query: { role: 'admin' } }, viewer: { query: { role: 'viewer' } } },
    });
    result = await explore(app, { browser });
  });

  test('finds every control of every screen, dialog and state', () => {
    expect(result.controls.map((c) => c.id).sort()).toEqual([
      'about.back-to-items',
      'items.about',
      'items.archive',
      'items.clear-search',
      'items.delete-all',
      'items.edit',
      'items.item-saved',
      'items.new-item',
      'items.new-item.cancel',
      'items.new-item.color',
      'items.new-item.name',
      'items.new-item.save',
      'items.search-items',
    ]);
    expect(result.screens).toEqual([
      { id: 'items', path: '/items', title: 'Items' },
      { id: 'about', path: '/about', title: 'About' },
    ]);
    expect(result.limit).toEqual({ hit: null, queued: [] });
    expect(result.failures).toEqual([]);
  });

  test('records roles, disabled state, repeated controls and how to reach them', () => {
    expect(byId(result, 'items.delete-all')!.roles).toEqual(['admin']);
    expect(byId(result, 'items.new-item')!.roles).toEqual(['admin', 'viewer']);
    expect(byId(result, 'items.archive')!.disabled).toBe(true);
    expect(byId(result, 'items.edit')).toMatchObject({ kind: 'button', name: null, samples: ['Edit Apple', 'Edit Pear'], locator: expect.stringContaining('button') });
    expect(byId(result, 'items.item-saved')!.kind).toBe('other');
    expect(byId(result, 'items.new-item.save')!.reach).toEqual([{ goto: '/items' }, { click: 'items.new-item' }]);
    expect(byId(result, 'items.clear-search')!.reach).toEqual([
      { goto: '/items' },
      { fill: 'items.search-items', example: 'zzz-no-match' },
    ]);
  });

  describe('and report it against its source', () => {
    let output: Report;
    let inSource: number;
    beforeAll(async () => {
      const scanned = await scan(app);
      inSource = scanned.controls.length;
      output = report(app, scanned, result);
    });

    test('writes screens that pass the format checks', () => {
      const screens = output.screens.map((screen) => parseScreen(JSON.stringify(screen), `screens/${screen.id}.json`));
      expect(screens.flatMap((parsed) => (parsed.ok ? [] : parsed.problems))).toEqual([]);
      expect(checkMap({ screens: screens.flatMap((parsed) => (parsed.ok ? [parsed.value] : [])), flows: [] })).toEqual([]);
      const items = output.screens[0]!.controls;
      expect(items.find((c) => c.id === 'items.edit')).toMatchObject({ origin: 'confirmed', locator: expect.stringContaining('button'), source: { file: 'src/App.tsx', line: 51 } });
    });

    test('accounts for every control and explains the missing ones', () => {
      const { coverage } = output;
      const inCode = coverage.confirmed.length + coverage.unreached.length + coverage.uncertain.filter((c) => c.side === 'code').length;
      const { confirmed, observed, uncertain } = coverage.totals.browser;
      expect([inCode, confirmed + observed + uncertain]).toEqual([inSource, result.controls.length]);
      expect(coverage.unreached.map((c) => `${c.name}: ${c.reason}`)).toEqual([
        'Export: inside condition `FLAGS.export`',
        'Old import: module never imported',
      ]);
      expect(coverage.observed).toEqual([]);
      expect(coverage.uncertain).toEqual([]);
      expect(coverage.percentage).toBe(86);
    });
  });
});

describe('explore a vanilla app', () => {
  let result: ExploreResult;
  beforeAll(async () => {
    result = await run(vanilla);
  });

  test('sees clickable divs, shadow roots, late arrivals, messages and unnamed controls', () => {
    expect(result.controls.map((c) => c.id).sort()).toEqual([
      'home.close-card',
      'home.find',
      'home.inside-shadow',
      'home.late-arrival',
      'home.load-later',
      'home.open-card',
      'home.remove',
      'home.save',
      'home.saved',
      'home.theme',
      'home.unnamed-1',
    ]);
    expect(byId(result, 'home.open-card')!.kind).toBe('button');
    expect(byId(result, 'home.unnamed-1')).toMatchObject({ name: null, locator: expect.stringContaining('button') });
  });

  test('says which limit stopped it and what was left', async () => {
    const limited = await run(vanilla, { limits: { actions: 2 } });
    expect(limited.actions).toBe(2);
    expect(limited.limit.hit).toBe('actions');
    expect(limited.limit.queued.length).toBeGreaterThan(0);
  });
});

describe('a form that enables its button once filled', () => {
  test('is filled and sent', async () => {
    const server = await serve('form-app');
    const result = await run(server);
    await server.close();
    expect(byId(result, 'sign-up.account-created') ?? byId(result, 'home.account-created')).toMatchObject({
      reach: [{ goto: '/' }, { fill: 'home.email', example: 'alex.doe@example.com' }, { click: 'home.create' }],
    });
    expect(result.failures).toEqual([]);
  });
});

describe('reset', () => {
  test('is called before each replayed path', async () => {
    let resets = 0;
    const server = await serve('vanilla-app', (request, response) => {
      if (request.url !== '/api/reset') return false;
      resets++;
      response.end();
      return true;
    });
    const result = await run(server, { writes: 'allow', reset: { method: 'POST', path: '/api/reset' }, limits: { actions: 2 } });
    await server.close();
    expect(resets).toBe(1 + result.actions);
  });
});
