import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { launchBrowser, validate, walk, type Control, type WalkResult } from '../src/index.ts';
import { project } from './project.ts';
import { serve, type FixtureServer } from './serve.ts';

let browser: Browser;
let server: FixtureServer;
let dir: string;
let result: WalkResult;
let outcomes: Record<string, string>;

const HOME = [{ goto: '/' }];
const SAVE = [...HOME, { click: 'home.save' }];
const ARCHIVE = [...HOME, { click: 'home.archive' }];
const CLASS = [{ goto: '/class/1' }];
const control = (id: string, kind: Control['kind'], name: string | null, reach: Control['reach'], more: Partial<Control> = {}): Control => ({
  id,
  kind,
  name,
  roles: ['admin'],
  origin: 'inferred',
  reach: reach!,
  ...more,
});
const SCREENS = [
  {
    id: 'home',
    path: '/',
    controls: [
      control('home.branch', 'combobox', 'Branch', HOME),
      control('home.day', 'combobox', 'Day', HOME),
      control('home.rows', 'combobox', 'Rows', HOME),
      control('home.download', 'button', null, HOME),
      control('home.save', 'button', 'Save', HOME),
      control('home.archive', 'button', 'Archive', HOME),
      control('home.note', 'button', 'Note', HOME),
      control('home.saved', 'other', 'Class saved', SAVE),
      control('home.announced', 'other', 'Saving is over', SAVE),
      control('home.archived', 'other', 'Class archived', ARCHIVE),
      control('home.archived-why', 'other', null, ARCHIVE, { pattern: 'It leaves the {place}' }),
      control('home.archived-undo', 'button', 'Undo', ARCHIVE),
      control('home.noted', 'other', 'Note taken', [...HOME, { click: 'home.note' }]),
    ],
  },
  { id: 'plans', path: '/plans', controls: [control('plans.plan', 'combobox', 'Plan', [{ goto: '/plans' }])] },
  {
    id: 'class',
    path: '/class/:id',
    example: '/class/1',
    controls: [
      control('class.person', 'link', null, CLASS, { pattern: '{person}' }),
      control('class.remove', 'button', null, [{ goto: '/class/2' }], { pattern: 'Remove {person}' }),
    ],
  },
];
const flow = (id: string, click: string, visible: string) => ({ version: '1', id, goal: id, role: 'admin', status: 'draft', start: '/', steps: [{ click }], expect: { visible } });

beforeAll(async () => {
  [browser, server, dir] = await Promise.all([launchBrowser(), serve('drawn-parts-app'), mkdtemp(join(tmpdir(), 'uiatlas-parts-'))]);
  await mkdir(join(dir, 'screens'));
  await mkdir(join(dir, 'flows'));
  for (const screen of SCREENS) await writeFile(join(dir, 'screens', `${screen.id}.json`), JSON.stringify({ version: '1', title: screen.id, ...screen }));
  for (const each of [flow('saved', 'home.save', 'home.saved'), flow('archived', 'home.archive', 'home.archived')]) await writeFile(join(dir, 'flows', `${each.id}.json`), JSON.stringify(each));
  const app = project(dir, { baseUrl: server.origin, roles: { admin: {} } });
  result = await walk(app, { browser, patience: 800 });
  const { results } = await validate(app, { browser, patience: 800 });
  outcomes = Object.fromEntries(results.map((each) => [each.id, `${each.status}: ${each.message}`]));
}, 110_000);
afterAll(() => Promise.all([browser.close(), server.close(), rm(dir, { recursive: true, force: true })]));

const of = (id: string) => result.controls[id]!.roles.admin!;
const listed = (screen: string) => result.notInMap.filter((item) => item.screen === screen).map((item) => `${item.kind} ${item.name}`);

describe('what is drawn inside a dropdown', () => {
  test('the box that shows its value, or nothing yet, is a part of it, and so is an empty one over it', () => {
    expect(listed('home')).toEqual([]);
    expect(of('home.download')).toEqual({ status: 'confirmed' });
  });

  test('a small button in it, such as the one that clears it, is a control', () => {
    expect(listed('plans')).toEqual(['button null']);
  });
});

describe('messages of a part of the page that is read out', () => {
  test('are found where only "aria-live" says so, also when the text is moved there later', () => {
    expect(of('home.saved')).toEqual({ status: 'confirmed' });
    expect(outcomes.saved).toMatch(/^passed/);
  });

  test('each item of a list of them is one, told by any of its texts', () => {
    expect(of('home.archived')).toEqual({ status: 'confirmed' });
    expect(of('home.archived-why')).toEqual({ status: 'confirmed' });
    expect(of('home.archived-undo')).toEqual({ status: 'confirmed' });
    expect(outcomes.archived).toMatch(/^passed/);
  });

  test('what only a screen reader is told, and what a log says, are none', () => {
    expect(of('home.announced').status).toBe('not shown');
    expect(of('home.noted').status).toBe('not shown');
  });
});

test('links to records with a code, in cards, are one control however many there are', () => {
  expect(of('class.person')).toEqual({ status: 'confirmed' });
  expect(listed('class')).toEqual([]);
});
