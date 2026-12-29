import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { explore, launchBrowser, validate, walk, type Control } from '../src/index.ts';
import { project } from './project.ts';
import { serve } from './serve.ts';

const browser = await launchBrowser();
const server = await serve('hash-app');
const folders: string[] = [];
afterAll(async () => {
  await browser.close();
  await server.close();
  await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
});

const control = (id: string, kind: Control['kind'], name: string, more: Partial<Control> = {}): Control => ({ id, kind, name, roles: ['admin', 'clerk'], origin: 'inferred', reach: [{ goto: '/#/orders' }], ...more });
// More of them than pages the walk opens, so that some page walks two.
const PANELS = ['filters', 'totals', 'notes', 'files', 'routes', 'taxes', 'offers', 'returns', 'drivers', 'claims'];
const order = [{ goto: '/#/orders/17' }];
const screens = {
  home: { path: '/#/home', controls: [
    control('home.refresh', 'button', 'Refresh', { reach: [{ goto: '/#/home' }] }),
    control('home.to-home', 'link', 'Home', { reach: [{ goto: '/#/home' }], alsoOn: ['orders', 'order'] }),
    control('home.to-orders', 'link', 'Orders', { reach: [{ goto: '/#/home' }], alsoOn: ['orders', 'order'] }),
  ] },
  orders: { path: '/#/orders', controls: [
    ...PANELS.flatMap((name) => [
      control(`orders.${name}`, 'button', `Show ${name}`),
      control(`orders.copy-${name}`, 'button', `Copy ${name}`, { reach: [{ goto: '/#/orders' }, { click: `orders.${name}` }] }),
    ]),
    { ...control('orders.open', 'link', ''), name: null, pattern: 'Order {number}' },
  ] },
  order: { path: '/#/orders/:id', example: '/#/orders/17', controls: [
    control('order.archive', 'button', 'Archive', { roles: ['admin'], reach: order }),
    control('order.archived', 'other', 'Order archived', { roles: ['admin'], reach: [...order, { click: 'order.archive' }] }),
  ] },
};

async function mapped(change: (all: typeof screens) => void = () => {}) {
  const dir = await mkdtemp(join(tmpdir(), 'uiatlas-hash-'));
  folders.push(dir);
  await mkdir(join(dir, 'screens'));
  const all = structuredClone(screens);
  change(all);
  for (const [id, screen] of Object.entries(all)) await writeFile(join(dir, 'screens', `${id}.json`), JSON.stringify({ version: '1', id, title: id, ...screen }));
  return project(dir, { baseUrl: server.origin, roles: { admin: { query: { role: 'admin' } }, clerk: { query: { role: 'clerk' } } } });
}

test('walks a map whose addresses are after the "#", each way from a page of its own', async () => {
  const result = await walk(await mapped(), { browser, patience: 600 });
  expect(result.text).not.toMatch(/Not shown|Way fails/);
  expect(result.ok).toBe(true);
  expect(result.notInMap).toEqual([]);
}, 60_000);

test('says when a control is on another screen than the map says', async () => {
  const result = await walk(await mapped((all) => void (all.home.controls[0]!.reach = [{ goto: '/#/orders' }])), { browser, patience: 600 });
  expect(result.controls['home.refresh']!.roles.admin).toMatchObject({ status: 'not shown', message: 'not on screen at /#/orders (its screen is /#/home)' });
}, 60_000);

test('follows a flow over those addresses, from one screen to another', async () => {
  const app = await mapped();
  await mkdir(join(app.dir, 'flows'));
  const flow = {
    version: '1', id: 'order.archive', goal: 'Archive an order', role: 'admin', status: 'draft', start: '/#/orders',
    steps: [{ click: 'orders.open', row: '18' }, { click: 'order.archive' }],
    expect: { text: ['Archived 1 times', 'Order archived'] },
  };
  await writeFile(join(app.dir, 'flows', 'order.archive.json'), JSON.stringify(flow));
  const { results } = await validate(app, { browser });
  expect(results).toEqual([expect.objectContaining({ id: 'order.archive', status: 'passed' })]);
}, 60_000);

test('explores the screens that are told apart by what follows the "#"', async () => {
  const app = await mapped();
  const result = await explore(app, { browser });
  expect(result.screens.map((screen) => screen.path).sort()).toEqual(['/#/home', '/#/orders', '/#/orders/:id']);
  expect(result.controls.filter((each) => each.name === 'Archive')).toHaveLength(1);
}, 60_000);
