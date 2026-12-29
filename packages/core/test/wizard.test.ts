import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { explore, launchBrowser, report, validate, type ExploredControl, type ExploreResult, type Project } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve, type FixtureServer } from './serve.ts';

let browser: Browser;
let server: FixtureServer;
let app: Project;
let result: ExploreResult;
beforeAll(async () => {
  [browser, server] = await Promise.all([
    launchBrowser(),
    serve('wizard-app', (request, response) => {
      if (!request.url!.startsWith('/api/')) return false;
      response.end('ok');
      return true;
    }),
  ]);
  app = project(join(fixtureDir('wizard-app'), 'uiatlas'), {
    baseUrl: server.origin,
    routes: ['/', '/new'],
    roles: { admin: { query: { role: 'admin' } }, viewer: { query: { role: 'viewer' } } },
    writes: 'allow',
    reset: { method: 'POST', path: '/api/reset' },
  });
  result = await explore(app, { browser });
  console.log(result.actions, result.controls.length);
}, 180_000);
afterAll(() => Promise.all([browser.close(), server.close()]));

const byId = (id: string): ExploredControl => result.controls.find((c) => c.id === id)!;
const described = () => result.controls.map((c) => `${c.id} ${c.kind} ${c.roles.join('+')}`).sort();

describe('an app without a main element, with a wizard and lists of records', () => {
  test('completes every step of a form whose button waits for all of it', () => {
    for (const id of ['new.patient', 'new.full-name', 'new.date', 'new.video', 'new.video-address', 'new.reason', 'new.i-accept', 'new.create-visit', 'new.open-the-visit']) {
      expect(byId(id), id).toBeDefined();
    }
    expect(result.limit.hit).toBeNull();
    expect(result.failures).toEqual([]);
    expect(server.log).toContain('POST /api/visits');
  });

  test('records one control for the layout and for each kind of repeated thing', () => {
    expect(described().filter((line) => !line.startsWith('new.'))).toEqual([
      'home.book-on button admin+viewer',
      'home.confirm button admin',
      'home.next button admin+viewer',
      'home.previous button admin+viewer',
      'home.remove button admin+viewer',
      'home.unnamed-1 link admin+viewer',
      'home.unnamed-2 link admin+viewer',
      'layout.account-of button admin+viewer',
      'layout.new-visit link admin+viewer',
      'layout.week link admin+viewer',
    ]);
    // The times are data: one control.
    expect(result.controls.filter((c) => c.samples.includes('08:00'))).toHaveLength(1);
  });

  test('records the real steps of the way, which validate can take again', async () => {
    const create = byId('new.open-the-visit').reach!;
    expect(create.map((step) => Object.keys(step)[0])).toContain('select');
    const dir = await mkdtemp(join(tmpdir(), 'uiatlas-wizard-'));
    await mkdir(join(dir, 'screens'));
    await mkdir(join(dir, 'flows'));
    const empty = { version: '1' as const, files: 0, unreadable: [], controls: [] };
    for (const screen of report(app, empty, result).screens) await writeFile(join(dir, 'screens', `${screen.id}.json`), JSON.stringify(screen));
    const steps = create.map((step) => ('click' in step && step.click === 'new.create-visit' ? { ...step, effect: 'write' } : step));
    const flow = { version: '1', id: 'create', goal: 'create a visit', role: 'admin', status: 'draft', start: '/new', steps, expect: { visible: 'new.open-the-visit' } };
    await writeFile(join(dir, 'flows', 'create.json'), JSON.stringify(flow));
    const validation = await validate({ ...app, dir }, { browser });
    await rm(dir, { recursive: true, force: true });
    expect(validation.text).toContain('PASS create');
  });
});
