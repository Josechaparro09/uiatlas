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

const control = (id: string, name: string, kind = 'button') => ({ id, kind, name, roles: ['user'], origin: 'confirmed' });
const screen = (id: string, path: string, controls: object[]) => ({ version: '1', id, path, title: id, controls });
const SCREENS = [
  screen('home', '/', [control('home.amount', 'Amount', 'textbox'), control('home.pay', 'Pay'), control('home.more', 'Show terms')]),
  screen('register', '/register', [control('register.void', 'Void')]),
  screen('review', '/review', [control('review.confirm', 'Confirm')]),
  screen('history', '/history', [control('history.receipts', 'Receipts')]),
];

const PAY = { click: 'home.pay', effect: 'write' };
const flow = (id: string, expected: object, checks?: object[], more: object = {}) => ({
  version: '1',
  id,
  goal: id,
  role: 'user',
  status: 'draft',
  start: '/',
  steps: [PAY],
  expect: expected,
  ...(checks ? { checks } : {}),
  ...more,
});
const PAID = { text: 'Payment received' };

const FLOWS = [
  flow('at-end', PAID),
  flow('rows', PAID, [
    { goto: '/register', expect: { row: 'R-20', text: 'Number: R-20' } },
    { goto: '/register', expect: { row: 'R-7', text: 'State: Settled' } },
    { goto: '/register', expect: { row: 'Till summary', text: 'Closed' } },
  ]),
  flow('lines', PAID, [
    { goto: '/summary', expect: { text: 'Total $ 130' } },
    { goto: '/summary', expect: { text: '130' } },
    { goto: '/history', steps: [{ click: 'history.receipts' }], expect: { text: 'Receipt R-20 of Ana Ruiz' } },
  ]),
  flow('reads', { text: 'Terms of payment' }, undefined, { steps: [{ click: 'home.more' }] }),
  flow('end-row', { row: 'R-7', text: 'State: Voided' }, undefined, { start: '/register', steps: [{ click: 'register.void', row: 'R-7' }] }),
  flow('elsewhere', { text: 'Receipt R-21' }, undefined, { steps: [{ goto: '/review' }, { click: 'review.confirm', effect: 'write' }] }),
  flow('many', PAID, undefined, { steps: [{ fill: 'home.amount', example: '500' }, PAY] }),
  flow('approved', PAID, undefined, { status: 'approved' }),
  flow('failed', PAID, [{ goto: '/summary', expect: { text: 'Total $ 999' } }]),
  flow('inside', { text: '1 Dec 2026' }),
  flow('insides', { text: ['1 Dec 2026', 'Payments', 'Amoun'] }),
];

beforeAll(async () => {
  const handler: Parameters<typeof serve>[1] = (request, response) => {
    if (request.url !== '/api/pay') return false;
    response.end('ok');
    return true;
  };
  [browser, server, dir] = await Promise.all([launchBrowser(), serve('receipts-app', handler), mkdtemp(join(tmpdir(), 'uiatlas-unchecked-'))]);
  await mkdir(join(dir, 'screens'));
  await mkdir(join(dir, 'flows'));
  for (const item of SCREENS) await writeFile(join(dir, 'screens', `${item.id}.json`), JSON.stringify(item));
  for (const item of FLOWS) await writeFile(join(dir, 'flows', `${item.id}.json`), JSON.stringify(item));
  validation = await validate(project(dir, { baseUrl: server.origin, writes: 'allow', roles: { user: {} } }), { browser, patience: 600 });
}, 110_000);
afterAll(() => Promise.all([browser.close(), server.close(), rm(dir, { recursive: true, force: true })]));

const of = (id: string) => validation.results.find((result) => result.id === id)!;
const thanks = `${'Thank you. '.repeat(10)}`.slice(0, 77) + '...';

describe('what a passing draft shows and does not check', () => {
  test('at the end: what is new since before the writing request, messages first', () => {
    expect(of('at-end').message).toBe('passed (1 step)');
    expect(of('at-end').unchecked).toEqual([{ where: 'at the end', texts: ['Receipt R-20', 'Paid on 29 Dec 2026', thanks] }]);
    expect(validation.text).toContain(`PASS at-end: passed (1 step)\n  new and not checked, at the end: "Receipt R-20", "Paid on 29 Dec 2026", "${thanks}"\n`);
  });

  test('a check with a row: every value of it that was not so before', () => {
    expect(of('rows').message).toBe('passed (1 step, 3 checks)');
    expect(of('rows').unchecked.slice(1)).toEqual([
      { where: 'check 1 (/register) in the row of "R-20"', texts: ['Date: 29 Dec 2026', 'State: Recorded', 'Ana Ruiz'] },
    ]);
  });

  test('a check without a row: the lines that were not there before the task, each once', () => {
    expect(of('lines').message).toBe('passed (1 step, 3 checks)');
    // Of the last check the steps could not be done before, but the page they start on was seen.
    expect(of('lines').unchecked.slice(1)).toEqual([{ where: 'check 1 (/summary)', texts: ['Last: Ana Ruiz'] }]);
  });

  test('a flow that writes nothing is compared with what was there before its last step', () => {
    expect(of('reads').unchecked).toEqual([{ where: 'at the end', texts: ['Terms of payment: No refunds after 30 days'] }]);
  });

  test('an expected result in a row: what that row said before, apart', () => {
    expect(of('end-row').unchecked).toEqual([{ where: 'at the end in the row of "R-7"', texts: ['Date: 18 Nov 2026'], before: true }]);
    expect(validation.text).toContain('  as before: "Date: 18 Nov 2026" (at the end in the row of "R-7")');
  });

  test('at the end on another screen: also what the one before it showed, but not what every screen does', () => {
    expect(of('elsewhere').unchecked).toEqual([{ where: 'at the end', texts: ['Fee $ 5'] }]);
  });

  test('at most 12 texts for each place', () => {
    const { texts } = of('many').unchecked[0]!;
    expect(texts).toHaveLength(13);
    expect(texts.at(-1)).toBe('and 17 more');
    expect(validation.text).toContain('"Line 10", and 17 more');
  });

  test('says nothing of an approved flow or of one that fails', () => {
    expect(of('approved')).toMatchObject({ status: 'passed', unchecked: [] });
    expect(of('failed')).toMatchObject({ status: 'failed', unchecked: [] });
  });
});

describe('what is there before the first step', () => {
  test('says in which line, when that holds more', () => {
    expect(of('inside').message).toBe('the expected text "1 Dec 2026" is already there before the first step (in "Ends 31 Dec 2026"), so it proves nothing. What the task must leave as it is goes in "still"');
    expect(of('insides').message).toBe(
      'the expected texts "1 Dec 2026" (in "Ends 31 Dec 2026"), "Payments", "Amoun" (in "Amount Pay Show terms") are already there before the first step, so they prove nothing. What the task must leave as it is goes in "still"',
    );
  });
});
