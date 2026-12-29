import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { explore, launchBrowser, scan, type ExploreResult } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve } from './serve.ts';

describe('what a component is given', () => {
  test('entries of a menu, labels of a wrapper and the steps of a wizard', async () => {
    const result = await scan(project(join(fixtureDir('items-app'), 'uiatlas'), { source: ['../'] }));
    expect(result.controls.map((c) => [`${c.kind} ${c.name}`, ...c.conditions])).toEqual([
      ['menuitem Text the tenant'],
      ['menuitem Send a letter', 'flags.letters'],
      ['menuitem Archive lease'],
      ['menuitem Copy lease'],
      ['combobox null'],
      ['textbox Move-in date'],
      ['combobox Building'],
      ['textbox Unit number', 'in the step "The unit"'],
      ['textbox Deposit', 'in the step "The terms"'],
    ]);
  });
});

describe('records in other states', () => {
  let result: ExploreResult;
  beforeAll(async () => {
    const server = await serve('nested-items-app');
    const dir = join(fixtureDir('nested-items-app'), 'uiatlas');
    const roles = { clerk: {}, manager: { query: { role: 'manager' } } };
    const browser = await launchBrowser();
    result = await explore(project(dir, { baseUrl: server.origin, routes: ['/'], roles }), { browser });
    await browser.close();
    await server.close();
  }, 90_000);
  const named = (name: string) => result.controls.filter((c) => c.name === name);

  test('has a record of each state visited, or three where nothing tells them apart', () => {
    expect(named('Approve quote')).toHaveLength(1);
    expect(named('Return deposit')).toHaveLength(1);
  });

  test('has the menu opened for a single row in a new state', () => {
    expect(named('Release')).toHaveLength(1);
  });

  test('lists a link drawn beside the main content once, as part of the layout', () => {
    expect(named('All work').map((c) => c.id)).toEqual(['layout.all-work']);
  });

  test('has one control for an entry of the menus of two records, with all the roles', () => {
    expect(named('Renew').map((c) => [c.id, c.roles])).toEqual([['home.actions.renew', ['clerk', 'manager']]]);
  });
});
