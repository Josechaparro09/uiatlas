import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { explore, launchBrowser, report, scan, validate, type ExploreResult, type Project, type Validation } from '../src/index.ts';
import { assertAnswers } from '../src/explore/session.ts';
import { project } from './project.ts';
import { fixtureDir, serve, type FixtureServer } from './serve.ts';

let browser: Browser;
let server: FixtureServer;
let root: string;
beforeAll(async () => {
  const handler: Parameters<typeof serve>[1] = (request, response) => {
    if (request.url !== '/api/users' && request.url !== '/api/reset') return false;
    response.end('ok');
    return true;
  };
  [browser, server, root] = await Promise.all([launchBrowser(), serve('flows-app', handler), mkdtemp(join(tmpdir(), 'uiatlas-validate-'))]);
});
afterAll(() => Promise.all([browser.close(), server.close(), rm(root, { recursive: true, force: true })]));

const control = (id: string, name: string, more: object = {}) => ({ id, kind: 'button', name, roles: ['admin'], origin: 'confirmed', ...more });
const SCREEN = {
  version: '1',
  id: 'home',
  path: '/',
  title: 'Team',
  controls: [
    // The name is old on purpose: the data-guide still finds it.
    control('users.new', 'Add person', { guide: true }),
    control('users.help', 'Help', { guide: true }),
    control('home.export', 'Export'),
    control('home.refresh', 'Refresh'),
    control('home.archive', 'Archive'),
    control('home.invite', 'Invite'),
    control('home.name', 'Name', { kind: 'textbox' }),
    control('home.role', 'Role', { kind: 'combobox' }),
    control('home.save', 'Save'),
    control('home.created', 'User created', { kind: 'other' }),
    control('home.refreshed', 'List refreshed', { kind: 'other' }),
  ],
};
const CREATE = [
  { click: 'users.new' },
  { fill: 'home.name', example: 'Cy' },
  { select: 'home.role', option: 'Admin' },
  { click: 'home.save', effect: 'write' },
];
const flow = (id: string, steps: object[], visible = 'home.created', more: object = {}) => ({
  version: '1',
  id,
  goal: id,
  role: 'admin',
  status: 'draft',
  start: '/',
  steps,
  expect: { visible },
  ...more,
});

async function mapDir(name: string, flows: ReturnType<typeof flow>[]) {
  const dir = join(root, name);
  await mkdir(join(dir, 'screens'), { recursive: true });
  await mkdir(join(dir, 'flows'), { recursive: true });
  await writeFile(join(dir, 'screens', 'home.json'), JSON.stringify(SCREEN, null, 2));
  for (const item of flows) await writeFile(join(dir, 'flows', `${item.id}.json`), JSON.stringify(item, null, 2));
  return dir;
}
const app = (dir: string, config: Record<string, unknown> = {}): Project =>
  project(dir, { baseUrl: server.origin, roles: { admin: {} }, ...config });
const outcomes = (validation: Validation) => Object.fromEntries(validation.results.map((r) => [r.id, `${r.status}: ${r.message}`]));

describe('validate with writes allowed', () => {
  let validation: Validation;
  beforeAll(async () => {
    const dir = await mapDir('allow', [
      flow('pass', [...CREATE, { waitFor: 'home.created' }]),
      flow('renamed', [{ click: 'home.invite' }]),
      flow('disabled', [{ click: 'home.export' }]),
      flow('invisible', [{ click: 'home.archive' }]),
      flow('ambiguous', [{ click: 'users.help' }]),
      flow('no-effect', [...CREATE.slice(0, 3), { click: 'home.save' }]),
      flow('wrong-effect', [{ click: 'home.refresh', effect: 'write' }], 'home.refreshed'),
      flow('no-result', [{ click: 'home.refresh' }]),
      flow('proves-nothing', [{ click: 'home.refresh' }], 'home.refresh'),
      flow('wrong-page', [{ goto: '/elsewhere' }, { click: 'home.invite' }]),
      flow('wrong-role', [{ click: 'home.refresh' }], 'home.refreshed', { role: 'viewer' }),
    ]);
    validation = await validate(app(dir, { writes: 'allow', reset: { method: 'POST', path: '/api/reset' } }), { browser, patience: 400 });
  });

  test('passes a flow that does what it says', () => {
    expect(outcomes(validation).pass).toBe('passed: passed (5 steps)');
    expect(server.log).toContain('POST /api/users');
    expect(server.log).toContain('POST /api/reset');
  });

  test('names the step, the control and the cause', () => {
    expect(outcomes(validation)).toMatchObject({
      renamed: 'failed: step 1, control "home.invite": not found: no button named "Invite" is on the page /',
      disabled: 'failed: step 1, control "home.export": disabled',
      invisible: 'failed: step 1, control "home.archive": not visible',
      ambiguous: 'failed: step 1, control "users.help": ambiguous: 2 controls on the page match it',
      'no-effect': 'failed: step 4, control "home.save": it sends POST /api/users but the step has no "effect": "write"',
      'wrong-effect': 'failed: step 1, control "home.refresh": it is marked "effect": "write" but sends no writing request',
      'no-result': 'failed: the expected result "home.created" did not appear: the page says "List refreshed"',
      'proves-nothing': 'failed: the expected result "home.refresh" is already there before the first step, so it proves nothing',
      'wrong-page': 'failed: step 2, control "home.invite": wrong page: it is on / but the page is /elsewhere',
    });
  });

  test('checks the files first, with their position', () => {
    expect(validation.problems).toEqual([
      expect.stringMatching(/flows\/wrong-role\.json:10:16 Step 1 .*role "viewer" is not allowed/),
      expect.stringMatching(/flows\/wrong-role\.json:14:16 The expected result .*role "viewer" is not allowed/),
    ]);
    expect(outcomes(validation)['wrong-role']).toBe('failed: the file has problems');
    expect(validation.ok).toBe(false);
    expect(validation.text).toContain('FAIL renamed: step 1');
    expect(validation.text.split('\n').at(-1)).toBe('Total: 1 passed, 10 failed, 0 not completed (of 11)');
  });
});

describe('validate with writes blocked', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mapDir('block', [flow('create', [...CREATE, { click: 'home.refresh' }])]);
  });

  test('checks up to the step that writes, aborts it and does not call it passed', async () => {
    const before = server.log.filter((line) => line === 'POST /api/users').length;
    const validation = await validate(app(dir), { browser });
    expect(validation.results).toMatchObject([{ status: 'partial', message: 'checked up to step 4, not completed: writes are blocked' }]);
    expect(validation.text).toContain('PARTIAL create: checked up to step 4');
    expect(validation.ok).toBe(false);
    expect(server.log.filter((line) => line === 'POST /api/users')).toHaveLength(before);
    expect((await validate(app(dir), { browser, allowPartial: true, ids: ['create'] })).ok).toBe(true);
  });

  test('refuses an unknown flow and says when the app is not running', async () => {
    await expect(validate(app(dir), { browser, ids: ['nope'] })).rejects.toThrow('There is no flow "nope"');
    const down = app(dir, { baseUrl: 'http://127.0.0.1:1', reset: { method: 'POST', path: '/api/reset' } });
    await expect(validate(down, { browser })).rejects.toThrow('The app cannot be reached at http://127.0.0.1:1. Start it');
    await expect(explore(down, { browser })).rejects.toThrow('The app cannot be reached at http://127.0.0.1:1. Start it');
  });

  test('waits for an app that is slow to answer, and says so when it takes too long', async () => {
    const late = await serve(undefined, (_, response) => {
      setTimeout(() => response.end('ok'), 5500);
      return true;
    });
    await assertAnswers(app(dir, { baseUrl: late.origin }));
    await expect(assertAnswers(app(dir, { baseUrl: late.origin }), 1000)).rejects.toThrow(`The app took more than 1 second to answer at ${late.origin}. Wait until it is ready and try again.`);
    await late.close();
  }, 20_000);
});

describe('data-guide', () => {
  let result: ExploreResult;
  let app_: Project;
  beforeAll(async () => {
    app_ = project(join(fixtureDir('flows-app'), 'uiatlas'), { baseUrl: server.origin, source: ['..'], limits: { depth: 1 } });
    result = await explore(app_, { browser });
  });

  test('is the id of the control, in the browser and in the source', async () => {
    const byId = Object.fromEntries(result.controls.map((c) => [c.id, c]));
    expect(byId['users.new']).toMatchObject({ guide: true, name: 'New user' });
    expect(byId['users.remove']).toMatchObject({ guide: true, name: 'Remove' });
    expect(byId['users.help']).toMatchObject({ guide: true });
    const scanned = await scan(app_);
    expect(scanned.controls.find((c) => c.name === 'New user')!.guide).toBe('users.new');
    expect(report(app_, scanned, result).screens[0]!.controls.find((c) => c.id === 'users.new')).toMatchObject({ guide: true, origin: 'confirmed' });
  });

  test('warns when two different controls share one', () => {
    expect(result.warnings).toEqual(['On /, different controls share data-guide="users.help" (button "Help", link "Guide"). Give each its own value.']);
  });
});
