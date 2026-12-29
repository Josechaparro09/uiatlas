import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { explore, launchBrowser, type ExploreResult } from '../src/index.ts';
import { byValue } from '../src/explore/crawl.ts';
import { Exchange } from '../src/explore/exchange.ts';
import { screenNamed } from '../src/explore/forcing.ts';
import { shaper } from '../src/explore/paths.ts';
import { project } from './project.ts';
import { fixtureDir, serve } from './serve.ts';

describe('states, tabs, navigation and records', () => {
  let result: ExploreResult;
  beforeAll(async () => {
    const server = await serve('shared-states-app');
    const dir = join(fixtureDir('shared-states-app'), 'uiatlas');
    const roles = { clerk: {}, manager: { query: { role: 'manager' } } };
    const browser = await launchBrowser();
    result = await explore(project(dir, { baseUrl: server.origin, routes: ['/'], roles, source: ['../app.js'] }), { browser });
    await browser.close();
    await server.close();
  }, 120_000);
  const named = (name: string) => result.controls.filter((c) => c.name === name);

  test('opens a record of each state the source knows, however many there are, for every role', () => {
    expect(named('Approve cost').map((c) => c.roles)).toEqual([['clerk', 'manager']]);
  });

  test('opens a row under each tab', () => {
    expect(named('Reactivate')).toHaveLength(1);
  });

  test('lists navigation drawn inside the main element once', () => {
    expect(named('Contractors').map((c) => c.id)).toEqual(['layout.contractors']);
  });

  test('keeps a breadcrumb apart from the navigation link it shares its name and address with', () => {
    expect(named('All orders').map((c) => c.id).sort()).toEqual(['layout.all-orders', 'orders-detail.all-orders']);
  });

  test('has one dialog and one link to itself for all the records of a detail screen', () => {
    expect(named('Keep note').map((c) => c.id)).toEqual(['orders-detail.note.keep-note']);
    const own = result.controls.filter((c) => c.screen === 'orders-detail' && c.samples.some((name) => /^WO-|House|Wharf/.test(name)));
    expect(own.map((c) => c.id).sort()).toEqual(['orders-detail.record', 'orders-detail.record-2']);
  });
});

test('keeps screens and states ahead of repeated forms when a limit is near', () => {
  const path = (route: string, steps: object[] = [], again = false) => ({ route, steps: steps as never, depth: steps.length, ...(again ? { again } : {}) });
  const form = path('/a', [{ type: 'complete', key: 'save' }], true);
  const click = path('/a', [{ type: 'click', key: 'open' }]);
  const state = path('/a', [{ type: 'click', key: 'row', row: 'WO-2' }]);
  const screen = path('/b');
  expect([form, click, state, screen].sort(byValue)).toEqual([state, screen, click, form]);
});

test('names the screen of a forced state as the map does', () => {
  const paths = shaper(['/work-orders/:id']);
  const screens = [{ id: 'work-orders-detail', path: '/work-orders/:id' }];
  expect(screenNamed(screens, paths.shape)('/work-orders/WO-1043')).toBe('work-orders-detail');
});

test('gives each role what another found, and lets them all stop together', async () => {
  const exchange = new Exchange(2);
  const first = exchange.more(0);
  exchange.publish('row', 'WO-7');
  expect(await first).toBe(true);
  expect(exchange.items).toEqual([{ key: 'row', row: 'WO-7' }]);
  const both = await Promise.all([exchange.more(1), exchange.more(1)]);
  expect(both).toEqual([false, false]);
});

test('waits no longer for a role that stopped', async () => {
  const exchange = new Exchange(2);
  const waiting = exchange.more(0);
  exchange.leave();
  expect(await waiting).toBe(false);
});
