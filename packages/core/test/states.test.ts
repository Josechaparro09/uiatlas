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
  [browser, server] = await Promise.all([launchBrowser(), serve('states-app')]);
  app = project(join(fixtureDir('states-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/'] });
  result = await explore(app, { browser });
}, 90_000);
afterAll(() => Promise.all([browser.close(), server.close()]));

const named = (name: string): ExploredControl => result.controls.find((c) => c.name === name)!;

describe('controls that depend on the state of a record', () => {
  test('are found by opening one record of each state, on the same screens', () => {
    for (const name of ['Confirm', 'Check in', 'Reopen', 'Send reminder', 'Print key card', 'Refund', 'Rename lobby']) {
      expect(named(name), name).toBeDefined();
    }
    expect(result.screens.map((s) => s.path)).toHaveLength(2);
    expect(result.controls.filter((c) => c.name === 'Add note')).toHaveLength(1);
    expect(result.controls.filter((c) => c.name === 'Actions')).toHaveLength(1);
    expect(result.failures).toEqual([]);
  });

  test('say which row leads to them, so that the way can be taken again', async () => {
    expect(named('Check in').reach).toContainEqual({ click: named('Actions').id, row: 'BK-103' });
    const dir = await mkdtemp(join(tmpdir(), 'uiatlas-states-'));
    await mkdir(join(dir, 'screens'));
    await mkdir(join(dir, 'flows'));
    const empty = { version: '1' as const, files: 0, unreadable: [], controls: [] };
    for (const screen of report(app, empty, result).screens) await writeFile(join(dir, 'screens', `${screen.id}.json`), JSON.stringify(screen));
    const target = named('Refund');
    const flow = { version: '1', id: 'refund', goal: 'refund', role: 'user', status: 'draft', start: '/', steps: target.reach!.slice(1), expect: { visible: target.id } };
    await writeFile(join(dir, 'flows', 'refund.json'), JSON.stringify(flow));
    const validation = await validate({ ...app, dir }, { browser });
    await rm(dir, { recursive: true, force: true });
    expect(validation.text).toContain('PASS refund');
  });
});
