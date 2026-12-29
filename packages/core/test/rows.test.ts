import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { explore, find, formatFind, launchBrowser, parseFlow, report, validate, type ExploreResult, type Validation } from '../src/index.ts';
import { project } from './project.ts';
import { serve, type FixtureServer } from './serve.ts';

let browser: Browser;
let server: FixtureServer;
let dir: string;
let result: ExploreResult;
let validation: Validation;

const ORDER = 'home.unnamed-1';
const flow = (id: string, steps: object[], expected: object) => ({
  version: '1',
  id,
  goal: id.replaceAll('-', ' '),
  role: 'user',
  status: 'draft',
  start: '/',
  steps,
  expect: expected,
});
const open = (row?: string) => ({ click: ORDER, ...(row ? { row } : {}) });

beforeAll(async () => {
  [browser, server, dir] = await Promise.all([launchBrowser(), serve('rows-app'), mkdtemp(join(tmpdir(), 'uiatlas-rows-'))]);
  const app = project(dir, { baseUrl: server.origin, writes: 'allow', limits: { depth: 2 } });
  result = await explore(app, { browser });
  await mkdir(join(dir, 'screens'));
  await mkdir(join(dir, 'flows'));
  const empty = { version: '1' as const, files: 0, unreadable: [], controls: [] };
  for (const screen of report(app, empty, result).screens) await writeFile(join(dir, 'screens', `${screen.id}.json`), JSON.stringify(screen));
  const flows = [
    flow('open-second', [open('A-2')], { text: 'Opened A-2 for Bo' }),
    flow('open-first', [open()], { text: 'Opened A-1 for Ada' }),
    flow('several-rows', [open('A-')], { text: 'Opened' }),
    flow('no-such-row', [open('Z-9')], { text: 'Opened' }),
    flow('one-row-left', [{ fill: 'home.search', example: 'A-2' }, open()], { text: 'Opened A-2', gone: 'Cy' }),
    flow('replaced', [{ click: 'home.edit-price-of', row: 'Bo' }], { visible: 'home.save', row: 'Bo' }),
    flow('wrong-row-expected', [{ click: 'home.edit-price-of', row: 'Bo' }], { visible: 'home.save', row: 'Cy' }),
    flow('text-already-there', [open()], { text: 'Customer' }),
    flow('texts-already-there', [open()], { text: ['Customer', 'Never on this page', 'Orders'] }),
    flow('text-missing', [open()], { text: 'Opened A-9' }),
    flow('never-there', [open()], { gone: 'Zed' }),
    flow('still-there', [open()], { gone: 'Ada' }),
    flow('one-of-two-fails', [open()], { text: 'Opened A-1', gone: 'Ada' }),
  ];
  for (const item of flows) await writeFile(join(dir, 'flows', `${item.id}.json`), JSON.stringify(item));
  validation = await validate(app, { browser, patience: 400 });
}, 60_000);
afterAll(() => Promise.all([browser.close(), server.close(), rm(dir, { recursive: true, force: true })]));

describe('rows of a table', () => {
  test('a button that replaces another is its own control, one named after its row is not split', () => {
    expect(result.controls.map((c) => `${c.id} ${c.name}`).sort()).toEqual([
      'home.edit-price-of null',
      'home.save Save',
      'home.search Search',
      'home.unnamed-1 null',
    ]);
  });

  test('warns that the run may change its own data without a reset', () => {
    expect(result.warnings).toEqual([expect.stringMatching(/"writes" is "allow" and there is no "reset".*Add "reset"/)]);
  });

  test('a flow says which row it means and what the task produces', () => {
    const outcomes = Object.fromEntries(validation.results.map((r) => [r.id, `${r.status}: ${r.message}`]));
    expect(validation.problems).toEqual([]);
    expect(outcomes).toEqual({
      'open-second': 'passed: passed (1 step)',
      'open-first': 'passed: passed (1 step)',
      'several-rows': `failed: step 1, control "${ORDER}": ambiguous: 3 controls match "A-": "A-1", "A-2", "A-3"`,
      'no-such-row': expect.stringContaining(`failed: step 1, control "${ORDER}": no row or card with this control contains "Z-9" (0 matched); they contain "A-1`),
      'one-row-left': 'passed: passed (2 steps)',
      replaced: 'passed: passed (1 step)',
      'wrong-row-expected': expect.stringContaining('failed: the expected result "home.save" did not appear: no row or card with this control contains "Cy" (0 matched)'),
      'text-already-there': 'failed: the expected text "Customer" is already there before the first step, so it proves nothing. What the task must leave as it is goes in "still"',
      'texts-already-there': 'failed: the expected texts "Customer", "Orders" are already there before the first step, so they prove nothing. What the task must leave as it is goes in "still"',
      'text-missing': 'failed: the expected text "Opened A-9" did not appear; the closest text shown is "Opened A-1 for Ada"',
      'never-there': 'failed: the text "Zed" was never on the page, so its absence proves nothing',
      'still-there': 'failed: the text "Ada" is still on the page, but it should be gone',
      'one-of-two-fails': 'failed: the text "Ada" is still on the page, but it should be gone',
    });
  });

  test('find says the row and what is expected', async () => {
    const text = formatFind(await find(dir, 'open second'));
    expect(text).toContain(`1. Click "${ORDER}" (link) in the row of "A-2"`);
    expect(text).toContain('Expected: the page shows "Opened A-2 for Bo"');
  });

  test('an expected result must hold something, and "row" belongs to a control', () => {
    const problems = (expected: object) => {
      const parsed = parseFlow(JSON.stringify(flow('a', [open()], expected)), 'a.json');
      return parsed.ok ? [] : parsed.problems.map((p) => p.message);
    };
    for (const expected of [{}, { gone: 'Done', row: 'A-1' }]) {
      expect(problems(expected)).toEqual([expect.stringContaining('at least one of "visible", "text" and "gone"')]);
    }
  });
});
