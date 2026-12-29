import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { join } from 'node:path';
import { explore, launchBrowser, type ExploreResult } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve } from './serve.ts';

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
});
afterAll(() => browser.close());

const explored = async (name: string): Promise<ExploreResult> => {
  const server = await serve(name);
  const result = await explore(project(join(fixtureDir(name), 'uiatlas'), { baseUrl: server.origin, routes: ['/'] }), { browser });
  await server.close();
  return result;
};

describe('a form whose buttons are outside it', () => {
  let names: (string | null)[];
  let result: ExploreResult;
  beforeAll(async () => {
    result = await explored('outside-app');
    names = result.controls.map((c) => c.name);
  }, 90_000);

  test('is completed step by step, with the fields that a choice brings up', () => {
    expect(names).toEqual(expect.arrayContaining(['Monthly', 'Accept the terms', 'Place order', 'Print receipt']));
    expect(result.failures).toEqual([]);
    expect(result.rejected ?? []).toEqual([]);
  });

  test('is the one a button names with its form attribute, wherever the button is', () => {
    expect(names).toContain('Note saved');
  });

  test('does not take the toolbar buttons next to a filter form', () => {
    expect(names).not.toContain('Exported late orders');
  });

  test('a long list outside a form is tried with its first choice', () => {
    expect(names).toContain('Print branch list');
  });
});

describe('rows', () => {
  let result: ExploreResult;
  beforeAll(async () => {
    result = await explored('buttons-outside-forms-app');
  }, 90_000);

  test('keep two different buttons of one column apart, but not the names that are data', () => {
    const names = result.controls.map((c) => c.name);
    expect(names).toEqual(expect.arrayContaining(['Hand over', 'Set aside']));
    expect(names).not.toContain('Ada Fern');
    // One word is a command too, unless the column says it holds names.
    expect(names).toEqual(expect.arrayContaining(['Activate', 'Suspend']));
    expect(names).not.toContain('Dune');
  });

  test('that show up later in another state have their menu opened too', () => {
    expect(result.controls.map((c) => c.name)).toEqual(expect.arrayContaining(['Renew', 'Reopen']));
    expect(result.failures).toEqual([]);
  });
});

describe('assumptions about forms', () => {
  let names: (string | null)[];
  let result: ExploreResult;
  beforeAll(async () => {
    result = await explored('steps-app');
    names = result.controls.map((c) => c.name);
  }, 90_000);

  test('the button that goes on need not be the last one', () => expect(names).toContain('Print the trip'));
  test('a value already there that does not do is replaced', () => expect(names).toContain('Print the seats'));
  test('a next step that looks like the one before is not a refusal', () => {
    expect(names).toContain('Print the stay');
    expect((result.rejected ?? []).map((form) => form.button)).not.toContain('Next');
  });
  test('a button above the form that says it saves sends it', () => expect(names).toContain('Print the profile'));
  test('a button that only adds to a form is not what sends it', () => expect(names).toContain('Print the lines'));
  test('what a choice brings up is recorded even if the button stays disabled', () => expect(names).toContain('Front side'));
});
