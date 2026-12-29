import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { explore, launchBrowser, scan, type ExploreResult } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve, type FixtureServer } from './serve.ts';

describe('controls built the way component libraries build them', () => {
  let browser: Browser;
  let server: FixtureServer;
  let result: ExploreResult;
  beforeAll(async () => {
    [browser, server] = await Promise.all([launchBrowser(), serve('custom-app')]);
    const app = project(join(fixtureDir('custom-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/'], writes: 'allow' });
    result = await explore(app, { browser });
  }, 90_000);
  afterAll(() => Promise.all([browser.close(), server.close()]));

  const names = () => result.controls.map((control) => control.name);

  test('goes through hidden radios, a list drawn beside the real one and a date given in parts', () => {
    expect(result.failures).toEqual([]);
    for (const name of ['Pickup', 'Delivery', 'Street address', 'Customer', 'Date', 'Continue', 'Create order']) {
      expect(names(), name).toContain(name);
    }
  });

  test('leaves out what cannot be clicked, and arrows from ids', () => {
    expect(result.controls.map((control) => control.id)).toContain('home.name');
    for (const name of ['Only on hover', 'Leaving', 'month', 'Bo Oak']) expect(names(), name).not.toContain(name);
  });
});

describe('fields inside wrapper components', () => {
  test('are named by what the wrapper shows, or else by what identifies them', async () => {
    const found = await scan(project(join(fixtureDir('wrappers-app'), 'uiatlas'), { source: ['../src'] }));
    const inDialog = found.controls.filter((c) => c.file.endsWith('dialog.tsx'));
    // What opens a dialog is outside it, and a select of the app's own is one control.
    expect(inDialog.map((c) => `${c.name} ${c.layered ?? false}`)).toEqual(['New order false', 'Status true']);
    expect(found.controls.filter((c) => c.file.endsWith('fields.tsx')).map((c) => `${c.kind} ${c.name ?? c.hint}`)).toEqual([
      'textbox Quantity',
      'checkbox Gift wrap',
      'other Pickup',
      'combobox Category',
      'textbox name="reference"',
    ]);
  });
});
