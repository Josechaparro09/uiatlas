import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { scan, type ScanControl, type ScanResult } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir } from './serve.ts';

const scanFixture = (name: string, config: Record<string, unknown> = {}) =>
  scan(project(join(fixtureDir(name), 'uiatlas'), { source: ['../'], ...config }));

const named = (result: ScanResult, name: string) => result.controls.filter((control) => control.name === name);
const summary = (controls: ScanControl[]) =>
  controls.map((c) => `${c.file}:${c.line} ${c.kind} ${c.name ?? `{${c.nameExpression ?? ''}}`}`);

describe('scan of JSX', () => {
  let result: ScanResult;
  beforeAll(async () => {
    result = await scanFixture('tsx-app');
  });

  test('lists every control once, at the place it is written', () => {
    expect(summary(result.controls)).toEqual([
      'src/App.tsx:20 link Back to items',
      'src/App.tsx:29 link About',
      'src/App.tsx:31 textbox Search items',
      'src/App.tsx:40 button Clear search',
      'src/App.tsx:41 button New item',
      'src/App.tsx:42 button Delete all',
      'src/App.tsx:43 button Export',
      'src/App.tsx:44 button Archive',
      'src/App.tsx:51 button {`Edit ${item}`}',
      'src/App.tsx:57 other Item saved',
      'src/App.tsx:60 textbox Name',
      'src/App.tsx:61 combobox Color',
      'src/App.tsx:65 button Save',
      'src/App.tsx:73 button Cancel',
      'src/legacy.tsx:4 button Old import',
    ]);
    expect(result.unreadable).toEqual([]);
  });

  test('records conditions, repetition and reachability', () => {
    expect(named(result, 'Export')[0]).toMatchObject({ conditions: ['FLAGS.export'], reachable: true, repeated: false });
    expect(named(result, 'Save')[0]!.conditions).toEqual(['open']);
    expect(named(result, 'Old import')[0]!.reachable).toBe(false);
    expect(result.controls.find((c) => c.line === 51)).toMatchObject({
      repeated: true,
      nameExpression: '`Edit ${item}`',
      namePattern: '^edit .+$',
    });
  });
});

describe('scan of vanilla JavaScript', () => {
  let result: ScanResult;
  beforeAll(async () => {
    result = await scanFixture('vanilla-app');
  });

  test('follows factories across files and reads markup', () => {
    expect(summary(result.controls)).toEqual([
      'index.html:9 button Theme',
      'index.html:11 textbox Find',
      'main.js:4 other Saved',
      'main.js:7 button Late arrival',
      'main.js:11 button Save',
      'main.js:15 button Load later',
      'main.js:16 button Open card',
      'main.js:16 button Close card',
      'main.js:21 button Inside shadow',
      'main.js:25 button Remove',
      'main.js:28 button {}',
      'main.js:34 button Secret',
    ]);
    expect(named(result, 'Secret')[0]!.conditions).toEqual(['window.neverTrue']);
    expect(named(result, 'Remove')[0]!.repeated).toBe(true);
  });
});

describe('scan of indirect patterns', () => {
  let result: ScanResult;
  beforeAll(async () => {
    result = await scanFixture('patterns-app', { source: ['../', '../../vanilla-app/dom.js'] });
  });
  const control = (name: string) => named(result, name)[0];

  test('takes names from the list being repeated', () => {
    const nav = result.controls.filter((c) => c.file === 'nav.tsx');
    expect(nav.map((c) => [c.kind, c.nameOptions, c.repeated])).toEqual([
      ['link', ['Alpha', 'Beta'], true],
      ['button', ['CSV', 'PDF'], true],
    ]);
  });

  test('reads lists kept in a variable or in a module outside the source', () => {
    const menu = result.controls.filter((c) => c.file === 'menu.tsx');
    expect(menu.map((c) => [c.kind, c.nameOptions])).toEqual([['menuitem', ['Gamma']]]);
    expect(result.controls.some((c) => c.file.includes('shared'))).toBe(false);
  });

  test('reads tuples, conditional entries and the entries of an object', () => {
    const generated = result.controls.filter((c) => c.file === 'form.js' && c.nameOptions);
    expect(generated.map((c) => [c.kind, c.nameOptions])).toEqual([
      ['link', ['Delta', 'Omega', 'Sigma', 'Kappa']],
      ['button', ['Archive all']],
    ]);
  });

  test('follows labels through variables and helpers', () => {
    expect(['Email', 'City', 'Phone'].map((name) => control(name)?.kind)).toEqual(['textbox', 'textbox', 'textbox']);
  });

  test('takes the condition of the place an element is added', () => {
    expect(control('Undo')!.conditions).toEqual(['created']);
  });
});

describe('scan of templates', () => {
  test('reads what is between braces, and what is bound to an attribute that names, as expressions', async () => {
    const result = await scanFixture('templates-app');
    expect(summary(result.controls)).toEqual([
      'card.ts:3 button {`Give ${item.name}`}',
      'card.ts:4 button {item.hint}',
      "panel.html:2 button {'orders.open' | t}",
      'panel.html:3 button {`Raise ${person.name}`}',
      "panel.html:4 button {taken < places ? 'Book a place' : 'Join the queue'}",
      'panel.html:5 button {`Remove ${person.name}`}',
      'panel.html:6 button {`Archive ${order.code}`}',
      'panel.html:7 textbox {hint}',
      "panel.html:8 link {order.date | date: 'short'}",
      'panel.html:9 button Print',
      'panel.html:10 button Close',
    ]);
    const at = (line: number) => result.controls.find((control) => control.file === 'panel.html' && control.line === line)!;
    expect(at(3).namePattern).toBe('^raise .+$');
    expect(at(4).nameOptions).toEqual(['Book a place', 'Join the queue']);
    expect(at(5).namePattern).toBe('^remove .+$');
  });
});

describe('scan limits', () => {
  test('knows the components named in the config', async () => {
    const result = await scanFixture('tsx-app', { components: { Field: 'date' } });
    expect(named(result, 'Name')[0]!.kind).toBe('date');
  });
});

describe('scan of component libraries', () => {
  test('finds tabs, dialog buttons and clickable cards, and counts a wrapped control once', async () => {
    const result = await scanFixture('library-app');
    expect(summary(result.controls.filter((c) => c.file === 'page.tsx'))).toEqual([
      'page.tsx:8 other Sales',
      'page.tsx:10 button Remove',
      'page.tsx:11 button Keep',
      'page.tsx:12 button Yes, remove',
      'page.tsx:14 button Filters',
      'page.tsx:16 button More',
      'page.tsx:19 combobox Period',
      'page.tsx:22 button Open the summary',
    ]);
  });
});

describe('scan of elements made in code', () => {
  test('leaves out one that is never added to the page', async () => {
    const result = await scanFixture('detached-app');
    expect(result.controls.map((c) => c.name)).toEqual(['Help', 'Returned', 'Passed on']);
  });
});

describe('scan of local helpers and of libraries', () => {
  test('lists what each call of a helper makes, and neither a router nor the choices of a list', async () => {
    const result = await scanFixture('helpers-app');
    expect(result.controls.map((c) => `${c.kind} ${c.name ?? `{${c.nameExpression}}`}`)).toEqual([
      'link New',
      'textbox Email',
      'textbox Phone',
      'other Morning',
      'other Evening',
      'textbox {form.extraLabel}',
      'textbox City',
      'combobox Speciality',
      'combobox Patient',
    ]);
  });
});
