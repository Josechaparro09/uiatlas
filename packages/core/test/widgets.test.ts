import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { explore, launchBrowser, type ExploreResult } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve, type FixtureServer } from './serve.ts';

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
});
afterAll(() => browser.close());

const run = async (app: string) => {
  const server: FixtureServer = await serve(app);
  const result = await explore(project(join(fixtureDir(app), 'uiatlas'), { baseUrl: server.origin, routes: ['/'] }), { browser });
  await server.close();
  return result;
};
const listed = (result: ExploreResult) => result.controls.map((c) => `${c.kind} ${c.name}`).sort();

describe('widgets drawn around a hidden or transparent field', () => {
  let result: ExploreResult;
  beforeAll(async () => {
    result = await run('widgets-app');
  }, 90_000);

  test('are one control each, named by the field, and its popup list is not another, though its filter box is', () => {
    expect(listed(result)).toEqual(['button Add extras', 'button Back', 'button Save', 'checkbox I checked the data', 'checkbox Send reminders', 'combobox Billing', 'combobox Plan', 'combobox Status', 'textbox Filter choices']);
  });

  test('are operated through a part that works, down to their choices', () => {
    expect(result.failures).toEqual([]);
    expect(JSON.stringify(result.controls)).not.toContain('unnamed');
  });
});

describe('a layer over the whole page', () => {
  let result: ExploreResult;
  beforeAll(async () => {
    result = await run('overlay-app');
  }, 90_000);

  test('does not make the controls under it new ones, nor try them', () => {
    expect(listed(result)).toEqual(['button Got it', 'button Help', 'button New order', 'button null']);
    expect(result.failures).toEqual([]);
  });
});
