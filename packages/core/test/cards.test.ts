import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { find, formatFind, launchBrowser, validate, type Validation } from '../src/index.ts';
import { project } from './project.ts';
import { serve, type FixtureServer } from './serve.ts';

let browser: Browser;
let server: FixtureServer;
let dir: string;
let validation: Validation;

const control = (id: string, name: string, more: object = {}) => ({ id, kind: 'button', name, roles: ['user'], origin: 'confirmed', guide: true, ...more });
const SCREEN = {
  version: '1',
  id: 'home',
  path: '/',
  title: 'Board',
  controls: [
    control('board.add', 'Add card'),
    control('board.dismiss', 'Dismiss'),
    control('board.complete', 'Complete'),
  ],
};
const complete = (row?: string) => ({ click: 'board.complete', ...(row ? { row } : {}) });
const flow = (id: string, steps: object[], expected: object, role = 'user') => ({
  version: '1',
  id,
  goal: id.replaceAll('-', ' '),
  role,
  status: 'draft',
  start: '/',
  steps,
  expect: expected,
});

beforeAll(async () => {
  [browser, server, dir] = await Promise.all([launchBrowser(), serve('cards-app'), mkdtemp(join(tmpdir(), 'uiatlas-cards-'))]);
  await mkdir(join(dir, 'screens'));
  await mkdir(join(dir, 'flows'));
  await writeFile(join(dir, 'screens', 'home.json'), JSON.stringify(SCREEN));
  const flows = [
    flow('lone-card', [complete('Bruno')], { row: 'Bruno', text: ['Done'] }),
    flow('first-card', [complete()], { row: 'Ada', text: 'Done' }),
    flow('named-article', [{ click: 'board.dismiss', row: 'Pinned note' }], { row: 'Pinned note', text: 'Dismissed' }),
    flow('wrong-column', [complete('Bruno')], { row: 'Bruno', text: 'Todo' }),
    flow('other-record', [complete('Cy')], { row: 'Cy', text: 'Paint the door' }),
    flow('no-such-card', [complete('Zed')], { text: 'Completed' }),
    flow('several-cards', [complete('the')], { text: 'Completed' }),
    flow('not-repeated', [{ click: 'board.add', row: 'Ada' }], { text: 'Completed' }),
    flow('one-of-the-list', [complete('Ada')], { text: ['Completed the card of Ada', 'Completed the card of Cy'] }),
    flow('already-in-row', [complete('Ada')], { row: 'Ada', text: ['Done', 'Paint the door'] }),
    flow('gone-list', [{ click: 'board.dismiss' }], { gone: ['Read me', 'Never there'] }),
    flow('other-role', [complete('Ada')], { text: 'Completed' }, 'guest'),
  ];
  for (const item of flows) await writeFile(join(dir, 'flows', `${item.id}.json`), JSON.stringify(item));
  const app = project(dir, { baseUrl: server.origin, writes: 'allow', roles: { user: {}, guest: {} } });
  validation = await validate(app, { browser, patience: 400 });
}, 60_000);
afterAll(() => Promise.all([browser.close(), server.close(), rm(dir, { recursive: true, force: true })]));

const outcome = (id: string) => {
  const result = validation.results.find((r) => r.id === id)!;
  return `${result.status}: ${result.message}`;
};

describe('rows that are cards', () => {
  test('a card alone in its column is found by its record, and text shows where it went', () => {
    expect(outcome('lone-card')).toBe('passed: passed (1 step)');
    expect(outcome('named-article')).toBe('passed: passed (1 step)');
  });

  test('a repeated control without "row" passes with a warning', () => {
    expect(outcome('first-card')).toBe('passed: passed (1 step)');
    expect(validation.text).toContain('PASS first-card: passed (1 step)\n  warning: step 1, control "board.complete": 3 of them are on the page and the first was used; add "row" to say which');
    expect(validation.results.find((r) => r.id === 'lone-card')!.warnings).toEqual([]);
  });

  test('text is looked for in the card of that record only', () => {
    expect(outcome('wrong-column')).toMatch(/^failed: the expected text "Todo" did not appear in the row or card of "Bruno", which shows "Bruno Cut the hedge/);
    expect(outcome('other-record')).toMatch(/^failed: the expected text "Paint the door" did not appear in the row or card of "Cy"/);
  });

  test('says what the cards contain, or that the control is not repeated', () => {
    expect(outcome('no-such-card')).toMatch(/no row or card with this control contains "Zed" \(0 matched\); they contain "Ada Paint the door.*", "Cy Fix the tap/);
    expect(outcome('several-cards')).toMatch(/^failed: step 1, control "board\.complete": 3 rows or cards contain "the", where exactly one must: "Ada Paint the door.*", "Cy Fix the tap.*", "Bruno Cut the hedge.*"$/);
    expect(outcome('not-repeated')).toBe('failed: step 1, control "board.add": it is not repeated in rows or cards, so take "row" out of the step');
  });

  test('takes a list of texts, all of which must hold', () => {
    expect(outcome('one-of-the-list')).toMatch(/^failed: the expected text "Completed the card of Cy" did not appear; the closest text shown is "Completed the card of Ada"$/);
    expect(outcome('already-in-row')).toBe('failed: the expected text "Paint the door" is already there before the first step, so it proves nothing. What the task must leave as it is goes in "still"');
    expect(outcome('gone-list')).toBe('failed: the text "Never there" was never on the page, so its absence proves nothing');
  });

  test('does not refuse a role the map may not have seen', async () => {
    expect(validation.problems).toEqual([expect.stringContaining('but the role "guest" is not allowed to use it')]);
    const screen = { ...SCREEN, controls: SCREEN.controls.map((c) => ({ ...c, rolesIncomplete: true })) };
    await writeFile(join(dir, 'screens', 'home.json'), JSON.stringify(screen));
    const app = project(dir, { baseUrl: server.origin, writes: 'allow', roles: { user: {}, guest: {} } });
    const again = await validate(app, { browser, patience: 400, ids: ['other-role'] });
    expect(again.results[0]!.status).toBe('passed');
    expect(again.text).toContain('warning: Step 1 uses the control "board.complete", which the map has not seen for the role "guest" (its roles are incomplete)');
    expect(again.ok).toBe(true);
  });

  test('find shows every expected text', async () => {
    expect(formatFind(await find(dir, 'lone card'))).toContain('Expected: the row or card of "Bruno" shows "Done"');
  });
});
