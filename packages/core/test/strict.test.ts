import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { explore, launchBrowser, report, type ExploreResult, type Project, type ScanResult } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve, type FixtureServer } from './serve.ts';

let browser: Browser;
let server: FixtureServer;
beforeAll(async () => {
  [browser, server] = await Promise.all([launchBrowser(), serve('strict-app')]);
});
afterAll(() => Promise.all([browser.close(), server.close()]));

const app = (values: Record<string, string> = {}): Project =>
  project(join(fixtureDir('strict-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/'], source: ['..'], values });
const names = (result: ExploreResult) => result.controls.map((c) => c.name);

describe('forms that reject what is typed first', () => {
  let result: ExploreResult;
  beforeAll(async () => {
    result = await explore(app(), { browser });
  }, 90_000);

  test('get values that fit together, corrected after what the form says', () => {
    expect(names(result)).toContain('Access code');
    const steps = result.controls.find((c) => c.name === 'Access code')!.reach!;
    // Only what worked is recorded: each field once and one press.
    const fields = steps.flatMap((step) => ('fill' in step ? [step.fill] : []));
    expect(new Set(fields).size).toBe(fields.length);
    expect(steps.filter((step) => 'click' in step)).toHaveLength(1);
  });

  test('say what was not accepted when they still cannot be passed', () => {
    expect(result.rejected).toEqual([{ screen: '/', button: 'Open booking', error: 'That code is not known', checks: '"Access code": none found' }]);
    const scanned: ScanResult = {
      version: '1',
      files: 1,
      unreadable: [],
      controls: ['Confirm stay', 'Open booking'].map((name) => ({ kind: 'button' as const, name, file: 'index.html', line: 1, conditions: [], repeated: false, reachable: true })),
    };
    expect(report(app(), scanned, result).coverage.unreached[0]!.reason).toContain('the form at / did not accept the values: That code is not known');
  });
});

test('values given in the config win over invented ones', async () => {
  const result = await explore(app({ 'Access code': 'SESAME' }), { browser });
  expect(names(result)).toContain('Confirm stay');
  expect(result.rejected ?? []).toEqual([]);
}, 90_000);

test('a period outside any form and a choice that depends on another are filled', async () => {
  const filters = await serve('filter-app');
  const result = await explore(project(join(fixtureDir('filter-app'), 'uiatlas'), { baseUrl: filters.origin, routes: ['/'] }), { browser });
  await filters.close();
  expect(names(result)).toEqual(expect.arrayContaining(['Export period', 'Print label']));
  expect(result.rejected ?? []).toEqual([]);
}, 90_000);

test('a wizard without a form element is completed step by step', async () => {
  const loose = await serve('loose-app');
  const result = await explore(project(join(fixtureDir('loose-app'), 'uiatlas'), { baseUrl: loose.origin, routes: ['/'] }), { browser });
  await loose.close();
  expect(names(result)).toEqual(expect.arrayContaining(['Out', 'Accept', 'Create hire', 'Print contract']));
  expect(result.rejected ?? []).toEqual([]);
}, 90_000);

test('a page that has nothing to use yet is waited for', async () => {
  const late = await serve('late-app');
  const result = await explore(project(join(fixtureDir('late-app'), 'uiatlas'), { baseUrl: late.origin, routes: ['/'] }), { browser });
  await late.close();
  expect(names(result)).toContain('Arrived');
}, 90_000);

test('a button that waits for later dates and a number in a stated range gets them', async () => {
  const pickers = await serve('pickers-app');
  const result = await explore(project(join(fixtureDir('pickers-app'), 'uiatlas'), { baseUrl: pickers.origin, routes: ['/'] }), { browser });
  await pickers.close();
  expect(names(result)).toContain('Pay now');
  expect(result.rejected ?? []).toEqual([]);
}, 90_000);

test('a filtered list with pages is not taken for a form', async () => {
  const listing = await serve('listing-app');
  const result = await explore(project(join(fixtureDir('listing-app'), 'uiatlas'), { baseUrl: listing.origin, routes: ['/'] }), { browser });
  await listing.close();
  expect(names(result)).toContain('Next page');
  expect(result.rejected ?? []).toEqual([]);
}, 90_000);
