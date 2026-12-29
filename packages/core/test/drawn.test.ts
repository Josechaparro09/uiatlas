import { keyOf } from '../src/explore/identity.ts';
import { valueFor } from '../src/explore/values.ts';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { explore, launchBrowser, type ExploreResult } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve } from './serve.ts';

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
});
afterAll(() => browser.close());

const run = async (app: string) => {
  const server = await serve(app);
  const result = await explore(project(join(fixtureDir(app), 'uiatlas'), { baseUrl: server.origin, routes: ['/'] }), { browser });
  await server.close();
  return result;
};
const listed = (result: ExploreResult) => result.controls.map((c) => `${c.kind} ${c.name}`).sort();

describe('boxes drawn over a transparent native one, and a list behind a button', () => {
  let result: ExploreResult;
  beforeAll(async () => {
    result = await run('drawn-app');
  }, 90_000);

  test('are clicked where a person clicks them, and what they reveal is found', () => {
    expect(result.failures).toEqual([]);
    expect(listed(result)).toEqual(expect.arrayContaining(['button Restore', 'button Unpin']));
  });

  test('let a form be completed step by step', () => {
    expect(listed(result)).toEqual(expect.arrayContaining(['checkbox Consent signed', 'button Create order']));
  });

  test('make the button one combobox with its choices as values', () => {
    expect(listed(result)).toEqual(expect.arrayContaining(['combobox Patient']));
    expect(listed(result).filter((item) => /Carla|Luis|Pick one|null|button Patient/.test(item))).toEqual([]);
    expect(listed(result).filter((item) => item.endsWith('Search patient'))).toHaveLength(1);
    expect(JSON.stringify(result.controls)).toContain('"option":"Carla Ruiz CC-10"');
  });
});

describe('two tabs of a list with their own buttons and dialogs', () => {
  let result: ExploreResult;
  beforeAll(async () => {
    result = await run('tabs-app');
  }, 90_000);

  test('keeps the button of one tab apart from the one in its place on the other', () => {
    const names = result.controls.filter((c) => c.kind === 'button' && c.layer === null).map((c) => c.id.split('.').at(-1));
    expect(names.sort()).toEqual(['register-result-of', 'return', 'validate']);
  });

  test('keeps the dialogs apart, though their titles start with the words on the buttons', () => {
    const cancel = result.controls.filter((c) => c.name === 'Cancel').map((c) => c.layer);
    expect(cancel.sort()).toEqual(['Check result', 'Register result', 'Return result']);
  });
});

describe('a page that does not load the first time', () => {
  test('is asked for again', async () => {
    let asked = 0;
    const server = await serve(undefined, (request, response) => {
      if (request.url !== '/') return false;
      // The first request is left unanswered.
      if (++asked > 1) response.writeHead(200, { 'content-type': 'text/html' }).end('<button>Hello</button>');
      return true;
    });
    const result = await explore(project(join(fixtureDir('drawn-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/'] }), { browser });
    await server.close();
    expect(listed(result)).toContain('button Hello');
  }, 60_000);
});

describe('a field that is a button opening a calendar', () => {
  test('is given a day before the form is sent', async () => {
    const server = await serve('picker-app');
    const result = await explore(project(join(fixtureDir('picker-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/'] }), { browser });
    await server.close();
    expect(listed(result)).toContain('button Print slip');
  }, 90_000);
});

describe('a slider whose native input cannot be seen', () => {
  test('is listed by its name', async () => {
    const server = await serve('drawn-app');
    const result = await explore(project(join(fixtureDir('drawn-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/slider.html'] }), { browser });
    await server.close();
    expect(listed(result)).toContain('other Volume');
    expect(listed(result)).toContain('other Balance');
    // What a slider shows is its value, not its name.
    expect(listed(result)).not.toContain('other 30');
  }, 60_000);
});

describe('a combobox that opens a calendar', () => {
  test.each(['/input.html', '/spans.html', '/live.html'])('is given a day of it on %s', async (page) => {
    const server = await serve('picker-app');
    const result = await explore(project(join(fixtureDir('picker-app'), 'uiatlas'), { baseUrl: server.origin, routes: [page] }), { browser });
    await server.close();
    expect(listed(result)).toContain('button Print slip');
  }, 90_000);
});

describe('a text field that says how to write a date', () => {
  test('is given one written that way', () => {
    const field = (hint: string) => ({ kind: 'textbox', name: 'Visit day', inputType: 'text', min: '', max: '', spec: { hint, pattern: '', minLength: 0, maxLength: 0, autocomplete: '' } }) as never;
    expect(valueFor(field('mm/dd/yyyy'))).toMatch(/^\d\d\/\d\d\/\d{4}$/);
    expect(valueFor(field('DD.MM.AAAA'))).toMatch(/^([0-3]\d)\.([01]\d)\.\d{4}$/);
    expect(valueFor(field('YYYY-MM-DD'))).toMatch(/^\d{4}-\d\d-\d\d$/);
  });
});

describe('a box covered by something that has no size of its own', () => {
  test('is ticked by clicking where it is', async () => {
    const server = await serve('drawn-app');
    const result = await explore(project(join(fixtureDir('drawn-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/pseudo.html'] }), { browser });
    await server.close();
    expect(listed(result)).toContain('button Order');
  }, 60_000);
});

describe('a date field that only hears keys', () => {
  test('has its date typed', async () => {
    const server = await serve('picker-app');
    const result = await explore(project(join(fixtureDir('picker-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/masked.html'] }), { browser });
    await server.close();
    expect(listed(result)).toContain('button Print slip');
  }, 60_000);
});

describe('a label of a field that cannot be used, and a field with suggestions', () => {
  test('list no field for the first, and fill the second with one of them', async () => {
    const server = await serve('drawn-app');
    const result = await explore(project(join(fixtureDir('drawn-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/inert.html'] }), { browser });
    await server.close();
    expect(listed(result)).not.toContain('textbox Customer');
    expect(listed(result)).toContain('button Print slip');
  }, 60_000);
});

describe('a closed dropdown that is the list itself', () => {
  test('is opened and given a choice', async () => {
    const server = await serve('drawn-app');
    const result = await explore(project(join(fixtureDir('drawn-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/closed.html'] }), { browser });
    await server.close();
    expect(listed(result)).toContain('button Print slip');
  }, 60_000);
});

describe('a search box whose label is linked to nothing', () => {
  test('is left empty when its form is completed', async () => {
    const server = await serve('drawn-app');
    const result = await explore(project(join(fixtureDir('drawn-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/loose.html'] }), { browser });
    await server.close();
    expect(listed(result)).toContain('button Print slip');
  }, 60_000);
});

describe('a date asked for by a box that is no input', () => {
  test('is written into it', async () => {
    const server = await serve('picker-app');
    const result = await explore(project(join(fixtureDir('picker-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/editable.html'] }), { browser });
    await server.close();
    expect(listed(result)).toContain('button Print slip');
    expect(result.failures).toEqual([]);
  }, 60_000);
});

describe('a menu drawn inside a row of a table', () => {
  test('keeps its choices apart from the buttons of the row', async () => {
    const server = await serve('menu-row-app');
    const result = await explore(project(join(fixtureDir('menu-row-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/'] }), { browser });
    await server.close();
    for (const line of ['button Actions', 'button Edit', 'button Archive']) expect(listed(result)).toContain(line);
  }, 60_000);
});

describe('a list whose input cannot be seen at all', () => {
  test('is chosen from through the box drawn for it', async () => {
    const server = await serve('drawn-app');
    const result = await explore(project(join(fixtureDir('drawn-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/dummy.html'] }), { browser });
    await server.close();
    expect(listed(result)).toContain('combobox Doctor');
    expect(listed(result)).toContain('button Finish');
  }, 60_000);
});

describe('a list that shows no choice and has no name', () => {
  test('is a menu, and what is in it are its actions', async () => {
    const server = await serve('drawn-app');
    const result = await explore(project(join(fixtureDir('drawn-app'), 'uiatlas'), { baseUrl: server.origin, routes: ['/actions.html'] }), { browser });
    await server.close();
    for (const line of ['menuitem Edit', 'menuitem Archive', 'button Save']) expect(listed(result)).toContain(line);
  }, 60_000);
});

describe('the buttons that turn the pages of a calendar', () => {
  const key = (name: string) => keyOf('/', { kind: 'button', name, layer: null, group: null, locator: 'x', anchor: null, message: false, guide: null, area: null, account: false, href: null, wording: '', worded: false });

  test('are the same ones whatever month they say', () => {
    expect(key('Previous month, November 2026')).toBe(key('Previous month, December 2027'));
    expect(key('Previous year, December 2025')).not.toBe(key('Previous month, December 2025'));
    expect(key('Invoice, May 2026')).not.toBe(key('Invoice, June 2026'));
  });

  test('and a day in one place of its grid is one control in every month', () => {
    const day = (name: string, wording: string) => keyOf('/', { kind: 'button', name, layer: null, group: 'table:0|0|0', locator: 'x', anchor: null, message: false, guide: null, area: null, account: false, href: null, wording, worded: true });
    expect(day('1, Sunday November 2026', '#, sunday november #')).toBe(day('6, Sunday December 2026', '#, sunday december #'));
    expect(day('Edit 2026', 'edit #')).not.toBe(day('Delete 2026', 'delete #'));
  });
});
