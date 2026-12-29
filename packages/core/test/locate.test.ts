import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { launchBrowser, validate, type Validation } from '../src/index.ts';
import { project } from './project.ts';
import { serve, type FixtureServer } from './serve.ts';

let browser: Browser;
let server: FixtureServer;
let dir: string;
let validation: Validation;

const control = (id: string, name: string | null, more: object = {}) => ({ id, kind: 'button', name, roles: ['user'], origin: 'confirmed', ...more });
const SCREEN = {
  version: '1',
  id: 'home',
  path: '/',
  title: 'Orders',
  controls: [
    control('home.day', null, { pattern: '{weekday}, {day} de {month} de {year}' }),
    control('home.tag', null, { pattern: 'Tag {colour}' }),
    control('home.open', 'Open'),
    control('home.decide', null, { pattern: '{verb} order' }),
    control('home.create', 'Create order'),
  ],
};
const flow = (id: string, steps: object[], expected: object) => ({ version: '1', id, goal: id, role: 'user', status: 'draft', start: '/', steps, expect: expected });
const pick = (id: string, click: string, row: string, text: string) => flow(id, [{ click, row }], { text });
const create = (id: string, row: string, text: string) => flow(id, [{ click: 'home.create' }], { row, text });

beforeAll(async () => {
  [browser, server, dir] = await Promise.all([launchBrowser(), serve('cells-app'), mkdtemp(join(tmpdir(), 'uiatlas-locate-'))]);
  await mkdir(join(dir, 'screens'));
  await mkdir(join(dir, 'flows'));
  await writeFile(join(dir, 'screens', 'home.json'), JSON.stringify(SCREEN));
  const flows = [
    pick('day-by-name', 'home.day', '13 de agosto', 'Picked jueves, 13 de agosto'),
    pick('short-day', 'home.day', '3 de agosto', 'Picked lunes, 3 de agosto'),
    pick('many-days', 'home.day', 'agosto', 'Picked'),
    pick('outside-rows', 'home.tag', 'green', 'Picked Tag green'),
    pick('none-outside', 'home.tag', 'blue', 'Picked'),
    pick('part-of-a-number', 'home.open', 'CV-1023', 'Picked'),
    pick('whole-word', 'home.open', 'Ann', 'Picked Ann'),
    pick('two-in-a-row', 'home.decide', 'Zoe', 'Picked'),
    create('cell', 'CV-3', 'Packages: 2'),
    create('wrong-cell', 'CV-3', 'Packages: 3'),
    create('grid-cell', 'L-8', 'Units: 12'),
    create('wrong-grid-cell', 'L-8', 'Units: 1'),
    create('split-cell', 'K-7', 'Total: 90'),
    create('wrong-split-cell', 'K-7', 'Total: 9'),
    create('no-headings', 'B-2', 'Total: 61'),
    create('listed-value', 'Van 5', 'Stops: 4'),
    create('wrong-listed-value', 'Van 5', 'Driver: Kim'),
    create('far-part', 'CV-3', 'Leave at the back door of the warehouse, ring the bell twice and ask for the night shift, gate 9'),
  ];
  for (const item of flows) await writeFile(join(dir, 'flows', `${item.id}.json`), JSON.stringify(item));
  validation = await validate(project(dir, { baseUrl: server.origin }), { browser, patience: 400 });
}, 60_000);
afterAll(() => Promise.all([browser.close(), server.close(), rm(dir, { recursive: true, force: true })]));

const outcome = (id: string) => {
  const result = validation.results.find((r) => r.id === id)!;
  return `${result.status}: ${result.message}`;
};
const passed = 'passed: passed (1 step)';

describe('which repeated control "row" means', () => {
  test('the one that says the text in its own name, in a row or not', () => {
    expect(outcome('day-by-name')).toBe(passed);
    expect(outcome('outside-rows')).toBe(passed);
    expect(outcome('none-outside')).toBe('failed: step 1, control "home.tag": none of those on the page has "blue" in its name, and they are not in rows or cards');
  });

  test('never a part of a longer number, and a whole word before a part', () => {
    expect(outcome('short-day')).toBe(passed);
    expect(outcome('whole-word')).toBe(passed);
    expect(outcome('part-of-a-number')).toMatch(/^failed: step 1, control "home.open": no row or card with this control contains "CV-1023"/);
  });

  test('never the first of several with different names', () => {
    expect(outcome('many-days')).toBe(
      'failed: step 1, control "home.day": ambiguous: 4 controls match "agosto": "miércoles, 12 de agosto de 2026", "jueves, 13 de agosto de 2026", "lunes, 3 de agosto de 2026", "martes, 4 de agosto de 2026"',
    );
    expect(outcome('two-in-a-row')).toBe('failed: step 1, control "home.decide": ambiguous: 2 controls match "Zoe": "Approve order", "Reject order"');
  });
});

describe('a value under a heading', () => {
  test('holds when the cell of that column is the value', () => {
    for (const id of ['cell', 'grid-cell', 'split-cell', 'listed-value']) expect(outcome(id), id).toBe(passed);
  });

  test('says what the cell shows instead', () => {
    expect(outcome('wrong-cell')).toBe('failed: the expected "Packages: 3" is "2" in the row of "CV-3"');
    expect(outcome('wrong-grid-cell')).toBe('failed: the expected "Units: 1" is "12" in the row of "L-8"');
    expect(outcome('wrong-split-cell')).toBe('failed: the expected "Total: 9" is "90" in the row of "K-7"');
    expect(outcome('wrong-listed-value')).toBe('failed: the expected "Driver: Kim" is "Sam" in the row of "Van 5"');
  });

  test('takes no headings from a table that is not its own', () => {
    expect(outcome('no-headings')).toMatch(/^failed: the expected text "Total: 61" did not appear in the row or card of "B-2"/);
  });

  test('shows the closest part of a long row first', () => {
    expect(outcome('far-part')).toMatch(/closest to it is "Leave at the back door .*gate 7"; it shows "/);
  });
});
