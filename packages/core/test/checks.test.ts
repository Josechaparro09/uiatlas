import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { find, formatFind, launchBrowser, parseFlow, validate, type Validation } from '../src/index.ts';
import { project } from './project.ts';
import { serve, type FixtureServer, type Handler } from './serve.ts';

let browser: Browser;
let server: FixtureServer;
let dir: string;
let validation: Validation;

const fresh = () => ({
  people: [
    { name: 'Ana Ruiz', code: 'C02', balance: 1000 },
    { name: 'Ana Ruiz Gomez', code: 'C20', balance: 500 },
  ],
  movements: [
    { title: 'Opening C00', amount: 100, by: 'the owner' },
    { title: 'Opening C01', amount: 50, by: 'the owner' },
  ],
  till: 100,
});
let data = fresh();

const handler: Handler = (request, response) => {
  const { pathname, searchParams } = new URL(request.url!, 'http://fixture');
  if (!pathname.startsWith('/api/')) return false;
  if (pathname === '/api/reset') data = fresh();
  if (pathname === '/api/pay') {
    data.people[0]!.balance -= 300;
    data.till += 300;
    if (searchParams.has('both')) data.people[1]!.balance -= 300;
    if (!searchParams.has('unlisted')) data.movements.push({ title: 'Payment C02', amount: 300, by: 'Ana Ruiz' });
  }
  // Slow enough that a page read too early would look empty.
  setTimeout(() => response.end(JSON.stringify(data)), pathname === '/api/state' ? 250 : 0);
  return true;
};

const control = (id: string, name: string) => ({ id, kind: 'button', name, roles: ['user'], origin: 'confirmed', guide: true });
const screen = (id: string, path: string, controls: object[]) => ({ version: '1', id, path, title: id, controls });
const SCREENS = [
  screen('bank', '/', [control('bank.pay', 'Pay'), control('bank.pay-unlisted', 'Pay without entry'), control('bank.pay-both', 'Pay from both')]),
  screen('register', '/register', [
    control('register.tab-movements', 'Movements'),
    control('register.details', 'Details'),
    control('register.reconcile', 'Reconcile'),
  ]),
];

const PAID = { text: 'Payment received' };
const pay = (id = 'bank.pay') => ({ click: id, effect: 'write' });
const TAB = { click: 'register.tab-movements' };
const check = (expected: object, steps: object[] = [TAB]) => ({ goto: '/register', ...(steps.length ? { steps } : {}), expect: expected });
const flow = (id: string, expected: object, checks?: object[], step: object = pay()) => ({
  version: '1',
  id,
  goal: id.replaceAll('-', ' '),
  role: 'user',
  status: 'draft',
  start: '/',
  steps: [step],
  expect: expected,
  ...(checks ? { checks } : {}),
});
const ENTRY = { row: 'Payment C02', text: 'Amount: $ 300' };

const DETAILS = check({ text: 'Paid by Ana Ruiz' }, [TAB, { click: 'register.details', row: 'Payment C02' }]);
const OTHER = 'Ana Ruiz Gomez C20 $ 500';

const FLOWS = [
  flow('pay', PAID, [check(ENTRY)]),
  flow('only-balance', PAID, [check(ENTRY)], pay('bank.pay-unlisted')),
  flow('entry-already-there', PAID, [check({ text: 'Amount: $ 100' })]),
  flow('steps-only-after', PAID, [DETAILS]),
  flow('gone-and-still', PAID, [check({ gone: 'No payments yet', still: 'Register' }, []), check({ still: ['Opening C00', 'Opening C01'] })]),
  flow('never-gone', PAID, [check({ gone: 'Closed for the day' })]),
  flow('still-not-gone', PAID, [check({ text: 'Payment C02', gone: 'Opening C00' })]),
  flow('still-broken', PAID, [check({ still: 'Till: $ 100' }, [])]),
  flow('never-still', PAID, [check({ still: 'Payment C02' })]),
  flow('never-still-record', PAID, [check({ row: 'Payment C02', still: 'Amount: $ 300' })]),
  flow('row-shows', PAID, [check({ row: 'Opening C00', still: 'Amount: $ 100' })]),
  flow('keeps-other', { row: 'C02', text: '$ 700', still: 'Ana Ruiz' }),
  flow('keeps-page', { ...PAID, still: OTHER }),
  flow('breaks-other', { ...PAID, still: OTHER }, undefined, pay('bank.pay-both')),
  flow('breaks-row', { row: 'C20', text: '$ 200', still: '$ 500' }, undefined, pay('bank.pay-both')),
  flow('never-seen', { ...PAID, still: '$ 700' }),
  flow('check-writes', PAID, [check(ENTRY, [{ click: 'register.reconcile' }])]),
  flow('ambiguous-row', PAID, [check({ row: 'Opening', text: 'Amount: $ 300' })]),
];

async function mapDir(flows: ReturnType<typeof flow>[]) {
  await rm(join(dir, 'flows'), { recursive: true, force: true });
  await mkdir(join(dir, 'screens'), { recursive: true });
  await mkdir(join(dir, 'flows'));
  for (const item of SCREENS) await writeFile(join(dir, 'screens', `${item.id}.json`), JSON.stringify(item));
  for (const item of flows) await writeFile(join(dir, 'flows', `${item.id}.json`), JSON.stringify(item));
}
const app = (more: Record<string, unknown> = {}) =>
  project(dir, { baseUrl: server.origin, writes: 'allow', reset: { method: 'POST', path: '/api/reset' }, roles: { user: {} }, ...more });
const outcomes = (result: Validation) => Object.fromEntries(result.results.map((r) => [r.id, `${r.status}: ${r.message}`]));

beforeAll(async () => {
  [browser, server, dir] = await Promise.all([launchBrowser(), serve('ledger-app', handler), mkdtemp(join(tmpdir(), 'uiatlas-checks-'))]);
  await mapDir(FLOWS);
  validation = await validate(app(), { browser, patience: 600 });
}, 120_000);
afterAll(() => Promise.all([browser.close(), server.close(), rm(dir, { recursive: true, force: true })]));

const at = 'check 1 (/register)';

describe('checks', () => {
  test('a flow passes when the other places show the result too', () => {
    expect(validation.problems).toEqual([]);
    expect(outcomes(validation)).toMatchObject({
      pay: 'passed: passed (1 step, 1 check)',
      'steps-only-after': 'passed: passed (1 step, 1 check)',
      'gone-and-still': 'passed: passed (1 step, 2 checks)',
      'row-shows': 'passed: passed (1 step, 1 check)',
    });
  });

  test('says which check does not hold, and why', () => {
    expect(outcomes(validation)).toMatchObject({
      'only-balance': `failed: ${at}: the expected text "Amount: $ 300" did not appear: no row or card on the page contains "Payment C02"`,
      'entry-already-there': `failed: ${at}: the expected text "Amount: $ 100" is already there before the first step (in "Amount: $ 100 Details"), so it proves nothing. What the task must leave as it is goes in "still"`,
      'never-gone': `failed: ${at}: the text "Closed for the day" was never on the page, so its absence proves nothing`,
      'still-not-gone': `failed: ${at}: the text "Opening C00" is still on the page, but it should be gone`,
      'still-broken': expect.stringMatching(/^failed: check 1 \(\/register\): the text "Till: \$ 100" should have stayed, but it is not there; the closest text shown is "Till: \$ 400"$/),
      'never-still': `failed: ${at}: the text "Payment C02" was never on the page before the change, so finding it at the end proves nothing (it was not there; the closest text shown is "No payments yet")`,
      'never-still-record': `failed: ${at}: the text "Amount: $ 300" was never in the row or card of "Payment C02" before the change, so finding it at the end proves nothing (it was not there: no row or card on the page contains "Payment C02")`,
      'ambiguous-row': expect.stringMatching(/^failed: check 1 \(\/register\): the expected text "Amount: \$ 300" did not appear: 2 rows or cards contain "Opening", where exactly one must: ".*Opening.*", ".*Opening.*"$/),
    });
  });

  test('a check only looks', () => {
    expect(outcomes(validation)['check-writes']).toBe(`failed: ${at}, step 1, control "register.reconcile": it sends POST /api/reconcile, but a check only looks`);
  });

  test('a step that cannot be done is named with its check', async () => {
    await mapDir([flow('no-entry', PAID, [DETAILS], pay('bank.pay-unlisted'))]);
    const again = await validate(app(), { browser, patience: 600 });
    expect(again.results[0]!.message).toMatch(/^check 1 \(\/register\), step 2, control "register.details": no row or card with this control contains "Payment C02"/);
  });

  test('names the check whose page cannot be opened', async () => {
    await mapDir([flow('no-page', PAID, [{ goto: '//127.0.0.1:1/', expect: ENTRY }])]);
    const again = await validate(app(), { browser, patience: 600 });
    expect(again.results[0]!.message).toMatch(/^check 1 \(\/\/127\.0\.0\.1:1\/\): /);
  });

  test('with writes blocked the flow is partial and the checks after it are not run', async () => {
    await mapDir([flow('blocked', PAID, [check(ENTRY)])]);
    const before = server.log.filter((line) => line === 'GET /register').length;
    const again = await validate(app({ writes: 'block' }), { browser, patience: 600 });
    expect(outcomes(again).blocked).toBe('partial: checked up to step 1, not completed: writes are blocked');
    // Only the look before the first step.
    expect(server.log.filter((line) => line === 'GET /register')).toHaveLength(before + 1);
  });
});

describe('what must stay', () => {
  test('holds when the task leaves it alone', () => {
    expect(outcomes(validation)).toMatchObject({ 'keeps-other': 'passed: passed (1 step)', 'keeps-page': 'passed: passed (1 step)' });
  });

  test('fails when the task changes it, or when it was never there before', () => {
    expect(outcomes(validation)).toMatchObject({
      'breaks-other': expect.stringMatching(/^failed: the text "Ana Ruiz Gomez C20 \$ 500" should have stayed, but it is not there; the closest text shown is "/),
      'breaks-row': expect.stringMatching(/^failed: the text "\$ 500" should have stayed, but it is not there in the row or card of "C20"/),
      'never-seen': 'failed: the text "$ 700" was never on the page before the change, so finding it at the end proves nothing (it was not there; the closest text shown is "$ 1000")',
    });
  });
});

describe('the format of checks', () => {
  const problems = (more: object) => {
    const parsed = parseFlow(JSON.stringify({ ...flow('a', PAID), ...more }), 'a.json');
    return parsed.ok ? [] : parsed.problems.map((p) => `${p.path}: ${p.message}`);
  };

  test('takes "still" alone in a check but not as the whole expected result', () => {
    expect(problems({ checks: [check({ still: 'x', row: 'y' }, [])] })).toEqual([]);
    expect(problems({ expect: { still: 'x' } })).toEqual([expect.stringContaining('"still" alone does not show that a task worked')]);
  });

  test('refuses a step that writes', () => {
    expect(problems({ checks: [check(ENTRY, [TAB, pay('register.reconcile')])] })).toEqual([
      'checks[0].steps[1].effect: Check 1, step 2 has "effect": "write", but a check only looks. Move what changes data to the "steps" of the flow.',
    ]);
  });

  test('says what is wrong with a check', () => {
    expect(problems({ checks: [] })).toEqual([expect.stringContaining('The flow has a wrong "checks" value. Use a list with at least one check')]);
    expect(problems({ checks: [{ expect: {} }] })).toEqual([
      expect.stringContaining('Check 1 has no "goto" value. Add "goto" with a path'),
      expect.stringContaining('Check 1 has a wrong "expect" value. Use an object with at least one of "visible", "text", "gone" and "still"'),
    ]);
    expect(problems({ checks: [check(ENTRY, [{ fill: 'register.details' }])] })).toEqual([expect.stringContaining('Check 1, step 1 fills a field but has no "example"')]);
  });

  test('reports unknown controls and roles in checks, where they are', async () => {
    await mapDir([flow('unknown', PAID, [check(ENTRY), check({ visible: 'register.nothing' }, [{ click: 'register.nowhere' }])])]);
    const again = await validate(app(), { browser });
    expect(again.problems).toEqual([
      expect.stringContaining('Check 2, step 1 uses the control "register.nowhere", which no screen lists'),
      expect.stringContaining('The expected result of check 2 uses the control "register.nothing", which no screen lists'),
    ]);
  });
});

describe('find', () => {
  test('shows the checks under the expected result, and searches their words', async () => {
    await mapDir([flow('pay', { ...PAID, still: OTHER }, [check(ENTRY), check({ gone: 'No payments yet', still: 'Opening C00' }, [])])]);
    const found = await find(dir, 'payment amount opening');
    const text = formatFind(found);
    expect(found.flows[0]!.steps).toEqual(['1. Click "Pay" (button) - changes data']);
    expect(text).toContain(
      [
        `  Expected: the page shows "Payment received" and the page still shows "${OTHER}"`,
        '  Also checked: on /register, the row or card of "Payment C02" shows "Amount: $ 300"',
        '  Also checked: on /register, "No payments yet" is gone and the page still shows "Opening C00"',
      ].join('\n'),
    );
  });
});
