import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { launchBrowser, validate, walk } from '../src/index.ts';
import { project } from './project.ts';
import { serve, type FixtureServer } from './serve.ts';

let browser: Browser;
let server: FixtureServer;
const folders: string[] = [];
let paid = false;

beforeAll(async () => {
  const handler: Parameters<typeof serve>[1] = ({ url = '' }, response) => {
    if (!url.startsWith('/api/')) return false;
    if (url === '/api/pay') paid = true;
    if (url === '/api/reset') paid = false;
    response.end(JSON.stringify({ paid }));
    return true;
  };
  [browser, server] = await Promise.all([launchBrowser(), serve('bills-app', handler)]);
}, 60_000);
afterAll(() => Promise.all([browser.close(), server.close(), ...folders.map((folder) => rm(folder, { recursive: true, force: true }))]));

const control = (id: string, name: string | null, more: object = {}) => ({ id, kind: 'button', name, roles: ['cashier'], origin: 'confirmed', ...more });
const TOAST = 'div > div';
const PAID = { kind: 'other', pattern: 'Payment recorded with receipt {id}', reach: [{ goto: '/bills' }, { click: 'bills.pay', row: 'B-1' }] };
const screens = (more: object[] = []) => [
  { version: '1', id: 'home', path: '/', title: 'Home', controls: [control('home.record', 'Record a payment', { kind: 'link' })] },
  { version: '1', id: 'bills', path: '/bills', title: 'Bills', controls: [control('bills.pay', 'Pay'), ...more] },
  {
    version: '1',
    id: 'cycles',
    path: '/cycles',
    title: 'Cycles',
    controls: [control('cycles.months', 'By month', { kind: 'other' }), control('cycles.summary', null, { pattern: 'Summary of {month}' })],
  },
  { version: '1', id: 'receipt', path: '/receipt', title: 'Receipt', controls: [control('receipt.show', 'Show receipt')] },
];
const flow = (expected: object, checks?: object[], more: object = {}) => ({
  version: '1',
  id: 'pay',
  goal: 'pay',
  role: 'cashier',
  status: 'draft',
  start: '/bills',
  steps: [{ click: 'bills.pay', row: 'B-1', effect: 'write' }],
  expect: expected,
  ...(checks ? { checks } : {}),
  ...more,
});

async function folder(files: { id: string }[], flows: { id: string }[] = []) {
  const dir = await mkdtemp(join(tmpdir(), 'uiatlas-results-'));
  folders.push(dir);
  for (const [name, items] of [['screens', files], ['flows', flows]] as const) {
    await mkdir(join(dir, name));
    for (const item of items) await writeFile(join(dir, name, `${item.id}.json`), JSON.stringify(item, null, 2));
  }
  return dir;
}
const settings = (query: Record<string, string> = {}) => ({ baseUrl: server.origin, writes: 'allow', roles: { cashier: { query } }, reset: { method: 'POST', path: '/api/reset' } });
const run = async (item: ReturnType<typeof flow>, files = screens(), query?: Record<string, string>) => {
  paid = false;
  return validate(project(await folder(files, [item]), settings(query)), { browser, patience: 600 });
};

describe('a message that is expected', () => {
  test('is told by its words, never by its place alone, and what is there instead is said', async () => {
    const files = screens([control('bills.paid', null, { ...PAID, locator: TOAST })]);
    expect((await run(flow({ visible: 'bills.paid' }), files)).results[0]!.message).toBe('passed (1 step)');
    const { results } = await run(flow({ visible: 'bills.paid' }), files, { fault: 'message' });
    expect(results[0]).toMatchObject({ status: 'failed', message: 'the expected result "bills.paid" did not appear: in its place is "Payment kept"' });
  }, 60_000);

  test('says what the page says instead when the map gives no place', async () => {
    const { results } = await run(flow({ visible: 'bills.paid' }), screens([control('bills.paid', null, PAID)]), { fault: 'message' });
    expect(results[0]!.message).toBe('the expected result "bills.paid" did not appear: the page says "Payment kept"');
  }, 60_000);

  test('still lets a step find by its place what goes by another name', async () => {
    const files = screens([control('bills.paid', null, { ...PAID, locator: TOAST })]);
    const { results } = await run(flow({ row: 'B-1', text: 'State: Paid' }, undefined, { steps: [{ click: 'bills.pay', row: 'B-1', effect: 'write' }, { waitFor: 'bills.paid' }] }), files, { fault: 'message' });
    expect(results[0]!.message).toBe('passed (2 steps)');
  }, 60_000);

  test('gets no locator when it is walked', async () => {
    const dir = await folder(screens([control('bills.paid', null, { ...PAID, origin: 'inferred' })]));
    const result = await walk(project(dir, settings()), { browser, patience: 600, ids: ['bills'] });
    expect(result.controls['bills.paid']!.roles.cashier!.status).toBe('confirmed');
    const written = JSON.parse(await readFile(join(dir, 'screens', 'bills.json'), 'utf8')).controls.find((each: { id: string }) => each.id === 'bills.paid');
    expect(written.origin).toBe('confirmed');
    expect(written.locator).toBeUndefined();
  }, 60_000);
});

test('rows that hold the same text are shown, so that another can be chosen', async () => {
  const { results } = await run(flow({ row: 'Ana Ruiz', text: 'State: Paid' }));
  expect(results[0]!.message).toBe('the expected text "State: Paid" did not appear: 2 rows or cards contain "Ana Ruiz", where exactly one must: "B-1 Ana Ruiz Paid", "B-2 Ana Ruiz Open Pay"');
}, 60_000);

const RECEIPT = { goto: '/receipt', steps: [{ click: 'receipt.show' }] };
const adviceIn = (text: string) => text.split('\n').filter((line) => /^ {2}(new|as before|weak)/.test(line)).map((line) => line.trim());

describe('what a passing draft leaves unchecked', () => {
  const checks = [
    { ...RECEIPT, expect: { text: ['R-20', 'Ana Ruiz (C-1)', '29 Dec 2026', '$ 98.90', '$ 1.10'] } },
    { goto: '/', expect: { text: 'Taken today: $ 98.90' } },
    { goto: '/bills', expect: { row: 'B-2', still: 'State: Open' } },
  ];

  test('is short: values with their heading, only the new ones, each once, and what was there before apart', async () => {
    const { text, results } = await run(flow({ row: 'B-1', text: 'State: Paid' }, checks));
    expect(results[0]!.message).toBe('passed (1 step, 3 checks)');
    expect(adviceIn(text).filter((line) => !line.startsWith('weak'))).toEqual([
      'new and not checked, at the end: message "Payment recorded with receipt R-20" (a "row" leaves it out: expect the message here, and look at the row in "checks")',
      'as before: "Customer: Ana Ruiz" (at the end in the row of "B-1")',
      'new and not checked, check 1 (/receipt): "In words: ninety-eight and ninety", "Received: $ 100.00", "Service restored: Yes"',
      'new and not checked, check 2 (/): "Bills to pay: 1", "Receipt: R-20", "Customer: Ana Ruiz", "Value: $ 98.90"',
    ]);
    expect(text.split('\n').at(-1)).toBe('Total: 1 passed (1 with results not checked), 0 failed, 0 not completed (of 1)');
  }, 60_000);

  test('says which expected texts prove little, and how to write them', async () => {
    const { text, results } = await run(flow({ row: 'B-1', text: 'State: Paid' }, checks));
    expect(adviceIn(text).filter((line) => line.startsWith('weak'))).toEqual([
      'weak, check 1 (/receipt): "$ 98.90" is there 2 times: "Receipt R-20 for $ 98.90", "Value: $ 98.90". Write it with the words beside it',
      'weak, check 1 (/receipt): "29 Dec 2026", "$ 1.10" say nothing by themselves. Write "Date: 29 Dec 2026", "Change: $ 1.10"',
    ]);
    expect(results[0]!.weak).toContainEqual({ where: 'check 1 (/receipt)', text: '$ 98.90', spots: ['Receipt R-20 for $ 98.90', 'Value: $ 98.90'] });
    expect(results[0]!.weak).toContainEqual({ where: 'check 1 (/receipt)', text: '$ 1.10', write: 'Change: $ 1.10' });
  }, 60_000);

  test('says nothing when all of it is checked with its heading, on the page or in a row', async () => {
    const all = [
      { ...RECEIPT, expect: { text: ['Customer: Ana Ruiz (C-1)', 'Date: 29 Dec 2026', 'Value: $ 98.90', 'In words: ninety-eight and ninety', 'Received: $ 100.00', 'Change: $ 1.10', 'Service restored: Yes', 'Receipt R-20 for $ 98.90'] } },
      { goto: '/', expect: { text: ['Taken today: $ 98.90', 'Bills to pay: 1'] } },
      { goto: '/', expect: { row: 'R-20', text: ['Customer: Ana Ruiz', 'Value: $ 98.90'] } },
      { goto: '/bills', expect: { row: 'B-1', text: 'State: Paid', still: 'Customer: Ana Ruiz' } },
      { goto: '/cycles', steps: [{ click: 'cycles.months' }], expect: { text: 'Bills paid: 1' } },
    ];
    const { text } = await run(flow({ visible: 'bills.paid' }, all), screens([control('bills.paid', null, PAID)]));
    expect(text.split('\n')).toEqual([
      'PASS pay: passed (1 step, 5 checks)',
      expect.stringMatching(/^ {2}every change found on \d+ places is checked$/),
      'Total: 1 passed, 0 failed, 0 not completed (of 1)',
    ]);
  }, 60_000);

  test('does not call weak what says what it is or cannot be written longer, nor a link a value', async () => {
    const { text } = await run(flow({ row: 'B-1', text: 'State: Paid' }, [
      { goto: '/till', expect: { text: ['Receipt R-20', 'Owes $ 5.00', 'R-20'] } },
      { goto: '/till', expect: { row: 'Cash 1', text: '$ 98.90' } },
    ]));
    expect(adviceIn(text).slice(2)).toEqual([
      'new and not checked, check 1 (/till): "Vera Stone", "Last used at 10:30 today", "Cleo Marsh"',
      'weak, check 1 (/till): "R-20" is there 2 times: "Receipt R-20 for $ 98.90", "Receipt R-20". Write it with the words beside it',
    ]);
  }, 60_000);

  test('a value under another heading than the expected one does not pass, and is said', async () => {
    const { results } = await run(flow({ row: 'B-1', text: 'State: Paid' }, [{ ...RECEIPT, expect: { text: 'Change: $ 98.90' } }]));
    expect(results[0]!.message).toBe('check 1 (/receipt): the expected "Change: $ 98.90" is "$ 1.10" on the page');
  }, 60_000);
});

describe('what differs on the other screens', () => {
  const changes = (text: string) => text.split('\n').filter((line) => line.includes('/cycles')).map((line) => line.trim());

  test('leaves out what a closed part of a card holds, and tells once what several addresses of a screen share', async () => {
    const checks = ['B-1', 'B-2'].map((code) => ({ goto: `/cycles?q=${code}`, expect: { still: 'Two cycles' } }));
    const { text, results } = await run(flow({ row: 'B-1', text: 'State: Paid' }, checks));
    expect(results[0]!.message).toBe('passed (1 step, 2 checks)');
    expect(changes(text)).toEqual(['changed and not checked, /cycles, tab "By month": "Bills paid: 1" (was "Bills paid: 0")']);
  }, 60_000);

  test('does not repeat what was said of the same screen', async () => {
    const { text } = await run(flow({ row: 'B-1', text: 'State: Paid' }, [{ goto: '/', expect: { text: 'Taken today: $ 98.90' } }, { goto: '/cycles', steps: [{ click: 'cycles.months' }], expect: { still: 'September 2026' } }]));
    expect(text).toContain('new and not checked, check 2 (/cycles): "Bills paid: 1"');
    expect(text).toContain('"Receipt: R-20"');
    // Only what no check was on: the receipt itself.
    expect(text.split('\n').filter((line) => line.includes('changed and not checked')).map((line) => line.trim())).toEqual([
      expect.stringMatching(/^changed and not checked, \/receipt: /),
    ]);
  }, 60_000);

  test('tells each of the records that now have the same value', async () => {
    const check = { goto: '/meters', expect: { still: 'Meters' } };
    const inRow = { goto: '/meters', expect: { row: 'M-1', still: 'Reader: Ana' } };
    const of = async (checks: object[]) => (await run(flow({ row: 'B-1', text: 'State: Paid' }, checks))).text.split('\n').filter((line) => line.includes('/meters')).map((line) => line.trim());
    expect(await of([check])).toEqual([
      'new and not checked, check 1 (/meters): "Seal: Blue", "Reader: Luis"',
      'changed and not checked, /meters in the row of "M-1": "Seal: Blue" (was "Red")',
      'changed and not checked, /meters in the row of "M-2": "Seal: Blue" (was "Red")',
    ]);
    expect(await of([inRow])).toEqual([
      'new and not checked, check 1 (/meters) in the row of "M-1": "Seal: Blue"',
      'changed and not checked, /meters in the row of "M-2": "Seal: Blue" (was "Red"), "Reader: Luis" (was "Ana")',
    ]);
  }, 60_000);

  test('takes a value that a check has under its heading for checked', async () => {
    const months = { goto: '/cycles', steps: [{ click: 'cycles.months' }] };
    const checks = [
      { ...months, expect: { text: 'Bills paid: 1' } },
      { ...months, steps: [...months.steps, { click: 'cycles.summary', row: 'October 2026' }], expect: { row: 'October 2026', text: 'Open bills: 1' } },
    ];
    const { text } = await run(flow({ row: 'B-1', text: 'State: Paid' }, checks));
    expect(changes(text).filter((line) => line.startsWith('changed'))).toEqual([]);
  }, 60_000);
});
