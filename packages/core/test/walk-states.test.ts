import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { launchBrowser, validate, walk, type Control, type WalkResult } from '../src/index.ts';
import { project } from './project.ts';
import { serve, type FixtureServer } from './serve.ts';

let browser: Browser;
const servers: FixtureServer[] = [];
const folders: string[] = [];
beforeAll(async () => {
  browser = await launchBrowser();
});
afterAll(async () => {
  await browser.close();
  await Promise.all(servers.map((server) => server.close()));
  await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
});

const control = (id: string, kind: Control['kind'], name: string | null, more: Partial<Control> = {}): Control => ({
  id,
  kind,
  name,
  roles: ['admin'],
  origin: 'inferred',
  ...more,
});

async function mapped(app: string, screens: { id: string; path: string; example?: string; controls: Control[] }[], flows: object[] = []) {
  const [server, dir] = await Promise.all([serve(app), mkdtemp(join(tmpdir(), 'uiatlas-states-'))]);
  servers.push(server);
  folders.push(dir);
  await mkdir(join(dir, 'screens'));
  await mkdir(join(dir, 'flows'));
  for (const screen of screens) await writeFile(join(dir, 'screens', `${screen.id}.json`), JSON.stringify({ version: '1', title: screen.id, ...screen }, null, 2));
  for (const flow of flows) await writeFile(join(dir, 'flows', `${(flow as { id: string }).id}.json`), JSON.stringify(flow));
  return project(dir, { baseUrl: server.origin, roles: { admin: {} } });
}

const of = (result: WalkResult, id: string) => result.controls[id]!.roles.admin!;

describe('a notice behind a dialog, and plain text', () => {
  const opened = [{ goto: '/' }, { click: 'home.new' }];
  const sent = [...opened, { click: 'home.send' }];
  const controls = [
    control('home.new', 'button', 'New receipt', { reach: [{ goto: '/' }] }),
    control('home.send', 'button', 'Send', { reach: opened }),
    control('home.sent', 'other', null, { pattern: 'Receipt {number} sent', reach: sent }),
    control('home.anything', 'other', null, { pattern: '{text}', reach: sent }),
    control('home.title', 'other', 'Receipt form', { reach: opened }),
    control('home.balance', 'other', null, { pattern: 'Balance of {customer}', reach: opened }),
    control('home.nothing', 'other', 'Total due', { reach: opened }),
  ];
  const flow = (id: string, visible: string) => ({
    version: '1',
    id,
    goal: id,
    role: 'admin',
    status: 'draft',
    start: '/',
    steps: [{ click: 'home.new' }, { click: 'home.send' }],
    expect: { visible },
  });
  const asText = 'it is on the page only as text, which is no control and no message: leave it out of the map, a flow can still check the text';
  let result: WalkResult;
  let outcomes: Record<string, string>;
  beforeAll(async () => {
    const app = await mapped('notices-app', [{ id: 'home', path: '/', controls }], [flow('told', 'home.sent'), flow('anything', 'home.anything')]);
    result = await walk(app, { browser, patience: 600 });
    const validation = await validate(app, { browser, patience: 600 });
    outcomes = Object.fromEntries(validation.results.map((each) => [each.id, each.status]));
  }, 100_000);

  test('a message told by a pattern is confirmed, but not by a pattern that is nothing but data', () => {
    expect(of(result, 'home.sent')).toEqual({ status: 'confirmed' });
    expect(of(result, 'home.anything').status).toBe('not shown');
    expect(outcomes).toEqual({ told: 'passed', anything: 'failed' });
  });

  test('what is only text on the page is told apart from what is missing', () => {
    expect(of(result, 'home.title')).toMatchObject({ status: 'not shown', message: asText });
    expect(of(result, 'home.balance')).toMatchObject({ status: 'not shown', message: asText });
    expect(of(result, 'home.nothing').message).toMatch(/^not on screen at \//);
  });
});

describe('what the map has, seen again in another state', () => {
  const list = [{ goto: '/' }];
  const drawer = (code: string) => [...list, { click: 'repairs.open', row: code }];
  const help = [...list, { click: 'repairs.help' }];
  let result: WalkResult;
  beforeAll(async () => {
    const app = await mapped('drawer-app', [
      {
        id: 'repairs',
        path: '/',
        controls: [
          control('repairs.open', 'link', null, { pattern: 'RP-{number}', reach: list }),
          control('repairs.help', 'button', 'Help', { reach: list }),
          control('repairs.close', 'button', 'Close drawer', { reach: drawer('RP-201') }),
          control('repairs.print', 'button', 'Print', { reach: drawer('RP-202') }),
          control('repairs.got-it', 'button', 'Got it', { reach: help }),
        ],
      },
      {
        id: 'property',
        path: '/property/:id',
        example: '/property/1',
        controls: [
          control('property.address', 'link', null, { pattern: '{address}', reach: [{ goto: '/property/1' }] }),
          control('property.sell', 'button', 'Sell', { reach: [{ goto: '/property/2' }] }),
        ],
      },
    ]);
    result = await walk(app, { browser, patience: 600 });
  }, 100_000);

  const listed = (screen: string) => result.notInMap.filter((item) => item.screen === screen && !item.id).map((item) => `${item.name} ${item.way.at(-1)}`);

  test('a drawer titled by its record holds the same controls for each, and another dialog does not', () => {
    expect(listed('repairs').sort()).toEqual([expect.stringMatching(/^Archive click repairs.open in the row of /), 'Close drawer click repairs.help']);
  });

  test('a link that is all data stands at its place for each record', () => {
    expect(listed('property')).toEqual([expect.stringMatching(/^Demolish goto /)]);
  });
});
