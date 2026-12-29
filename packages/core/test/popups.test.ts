import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { explore, launchBrowser, report, validate, type ExploreResult, type Project } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve, type FixtureServer } from './serve.ts';

let browser: Browser;
let server: FixtureServer;
let app: Project;
let result: ExploreResult;
beforeAll(async () => {
  [browser, server] = await Promise.all([launchBrowser(), serve('popup-app')]);
  app = project(join(fixtureDir('popup-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/'] });
  result = await explore(app, { browser });
}, 90_000);
afterAll(() => Promise.all([browser.close(), server.close()]));

const id = (name: string) => result.controls.find((c) => c.name === name)!.id;

describe('a popup that a field leaves open over the next button', () => {
  test('is closed, so that every step is explored, without losing the value or the dialog', () => {
    expect(result.controls.map((c) => c.name)).toEqual(expect.arrayContaining(['Meal', 'Meal ordered', 'Continue', 'Pick-up time', 'Finish', 'Stay booked']));
    expect(result.failures).toEqual([]);
    expect(result.rejected ?? []).toEqual([]);
  });

  test('is closed by validate before the step under it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'uiatlas-popups-'));
    await mkdir(join(dir, 'screens'));
    await mkdir(join(dir, 'flows'));
    const empty = { version: '1' as const, files: 0, unreadable: [], controls: [] };
    for (const screen of report(app, empty, result).screens) await writeFile(join(dir, 'screens', `${screen.id}.json`), JSON.stringify(screen));
    const flow = {
      version: '1',
      id: 'book',
      goal: 'book',
      role: 'user',
      status: 'draft',
      start: '/',
      steps: [
        { select: id('Extras'), option: 'Parking' },
        { click: id('Book a stay') },
        { fill: id('Arrival date'), example: '2027-02-01' },
        { click: id('Continue') },
        { fill: id('Pick-up time'), example: '09:00' },
        { click: id('Finish') },
      ],
      expect: { text: 'Stay booked' },
    };
    await writeFile(join(dir, 'flows', 'book.json'), JSON.stringify(flow));
    const validation = await validate({ ...app, dir }, { browser });
    await rm(dir, { recursive: true, force: true });
    expect(validation.text).toContain('PASS book');
  }, 60_000);
});
