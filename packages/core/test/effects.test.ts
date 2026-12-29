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

const START = () => ({
  taken: 40,
  orders: [
    { id: 'O-1', customer: 'Ana Ruiz', state: 'Open', owes: 90 },
    { id: 'O-2', customer: 'Bram Kestrel', state: 'Open', owes: 25 },
    { id: 'O-3', customer: 'Cleo Marsh', state: 'Paid', owes: 0 },
  ],
  payments: ['PG-905', 'PG-904', 'PG-903', 'PG-902', 'PG-901', 'PG-900'].map((code, at) => ({ code, order: 'O-3', amount: 10 + at })),
});
let state = START();
let seconds = 0;
// Whether the reset stops working once something was paid.
let breaks = false;

const control = (id: string, name: string, more: object = {}) => ({ id, kind: 'button', name, roles: ['cashier'], origin: 'confirmed', ...more });
const screen = (id: string, path: string, controls: object[], more: object = {}) => ({ version: '1', id, path, title: id, controls, ...more });
const link = (id: string, name: string) => control(id, name, { kind: 'link' });
const SCREENS = [
  screen('home', '/', [link('home.orders', 'Orders')]),
  screen('orders', '/orders', [control('orders.pay', 'Pay')]),
  screen('order', '/orders/:id', [control('order.payments', 'Payments', { kind: 'other' })], { example: '/orders/O-3' }),
  screen('queue', '/queue', [link('queue.orders', 'Orders')]),
  screen('register', '/register', [link('register.orders', 'Orders')]),
  screen('payment', '/payments/:id', [link('payment.orders', 'Orders')], { example: '/payments/PG-905' }),
  screen('prices', '/prices', [control('prices.print', 'Print')]),
  screen('staff', '/staff', [control('staff.hire', 'Hire', { roles: ['owner'] })]),
];
const PAY = { click: 'orders.pay', row: 'O-1', effect: 'write' };
const flow = (id: string, more: object = {}) => ({
  version: '1',
  id,
  goal: id,
  role: 'cashier',
  status: 'draft',
  start: '/orders',
  steps: [PAY],
  expect: { row: 'O-1', text: 'State: Paid' },
  ...more,
});
const FLOWS = [
  flow('pay'),
  flow('pay-other', { steps: [{ ...PAY, row: 'O-2' }], expect: { row: 'O-2', text: 'State: Paid' } }),
  flow('covered', {
    expect: { text: ['Open orders: 1', 'Payment PG-906 recorded'] },
    checks: [
      { goto: '/orders', expect: { row: 'O-1', text: ['State: Paid', 'Owes: $ 0'] } },
      { goto: '/', expect: { text: ['Taken today $ 130', '1 of 9 tables', 'PG-906 $ 90'] } },
      { goto: '/queue', expect: { gone: 'Ana Ruiz' } },
      { goto: '/register', expect: { row: 'PG-906', text: ['Time: 10:30', 'Order: O-1', 'Type: In', 'Amount: $ 90'] } },
      { goto: '/orders/O-1', steps: [{ click: 'order.payments' }], expect: { text: ['Owes in all: $ 0', 'PG-906 $ 90'] } },
      { goto: '/orders/O-1', steps: [{ click: 'order.payments' }], expect: { row: 'O-1', text: 'Owes: $ 0' } },
      { goto: '/payments/PG-906', expect: { text: 'Received in cash' } },
    ],
  }),
  flow('half', { checks: [{ goto: '/orders/O-1', expect: { text: 'Owes in all: $ 0' } }] }),
  flow('looks', { start: '/orders/O-3', steps: [{ click: 'order.payments' }], expect: { text: 'PG-905' } }),
  flow('approved', { status: 'approved' }),
  flow('stays', { expect: { text: ['Bram Kestrel', 'Payment PG-906 recorded'] } }),
  flow('wrong', { expect: { row: 'O-1', text: 'State: Lost' } }),
];

beforeAll(async () => {
  const handler: Parameters<typeof serve>[1] = ({ url = '', method }, response) => {
    if (!url.startsWith('/api/')) return false;
    if (url === '/api/reset') {
      if (breaks && state.payments[0]!.code === 'PG-906') response.statusCode = 500;
      else state = START();
    }
    const id = /^\/api\/pay\/(.+)$/.exec(url)?.[1];
    if (id && method === 'POST') {
      const order = state.orders.find((each) => each.id === id)!;
      state.taken += order.owes;
      state.payments.unshift({ code: 'PG-906', order: id, amount: order.owes });
      Object.assign(order, { state: 'Paid', owes: 0 });
      return (response.end('PG-906'), true);
    }
    seconds++;
    response.end(JSON.stringify({ ...state, clock: `10:0${Math.floor(seconds / 60) % 10}:${String(seconds % 60).padStart(2, '0')}` }));
    return true;
  };
  [browser, server, dir] = await Promise.all([launchBrowser(), serve('till-app', handler), mkdtemp(join(tmpdir(), 'uiatlas-effects-'))]);
  await mkdir(join(dir, 'screens'));
  await mkdir(join(dir, 'flows'));
  for (const item of SCREENS) await writeFile(join(dir, 'screens', `${item.id}.json`), JSON.stringify(item));
  for (const item of FLOWS) await writeFile(join(dir, 'flows', `${item.id}.json`), JSON.stringify(item));
}, 60_000);
afterAll(() => Promise.all([browser.close(), server.close(), rm(dir, { recursive: true, force: true })]));

const run = async (ids: string[], more: object = {}) => {
  state = START();
  server.log.length = 0;
  const app = project(dir, { baseUrl: server.origin, writes: 'allow', roles: { cashier: {}, owner: {} }, reset: { method: 'POST', path: '/api/reset' }, ...more });
  return validate(app, { browser, patience: 600, ids });
};
const linesOf = ({ text }: Validation) => text.split('\n').filter((line) => /changed|looked|change |could not/.test(line)).map((line) => line.trim());
const visits = (path: string) => server.log.filter((line) => line === `GET ${path}`).length;

describe('what a passing draft changes and does not check', () => {
  test('is told place by place: values, rows that come and go, lines, tabs and new pages', async () => {
    const validation = await run(['pay']);
    expect(linesOf(validation).slice(0, -1)).toEqual([
      'changed and not checked, every screen: "Open orders: 1" (was "Open orders: 2")',
      'changed and not checked, /: new row "PG-906": "Paid: $ 90"',
      'changed and not checked, /: "Taken today $ 130" (was "$ 40")',
      'changed and not checked, /: "1 of 9 tables busy" (was "2 of 9 tables busy")',
      // What the row of the result now owes was given with it.
      // The one that is left is alone in its part of the page now, and is still the same.
      'changed and not checked, /queue: the row "Ana Ruiz" is gone',
      // The oldest of the five shown made room for it, and is not gone.
      'changed and not checked, /register: new row "PG-906": "Time: 10:30", "Order: O-1", "Type: In", "Amount: $ 90"',
      'changed and not checked, /orders/O-1: "Owes in all: $ 0" (was "Owes in all: $ 90")',
      'changed and not checked, /orders/O-1, tab "Payments" in the row of "O-1": "Owes: $ 0" (was "$ 90")',
      'changed and not checked, /orders/O-1, tab "Payments": new row "PG-906": "$ 90"',
      'changed and not checked, /payments/PG-906: a new page, of the row "PG-906"',
    ]);
    // Five screens, and the pages of the order and of the payment, with a tab.
    expect(linesOf(validation).at(-1)).toMatch(/^looked at 8 places before and after \(\d+ s\)$/);
    const [result] = validation.results;
    expect(result!.unchecked).toContainEqual({ where: 'at the end in the row of "O-1"', texts: ['Owes: $ 0'] });
    expect(result!.changed).toContainEqual({ where: '/orders/O-1, tab "Payments"', as: 'changed', row: 'O-1', texts: [{ text: 'Owes: $ 0', was: '$ 90' }] });
    expect(validation.ok).toBe(true);
  }, 60_000);

  test('no screen that only other roles have is opened', async () => {
    await run(['pay']);
    expect(visits('/staff')).toBe(0);
    expect(visits('/prices')).toBe(2);
  }, 60_000);

  test('says so when all of it is checked', async () => {
    const validation = await run(['covered']);
    expect(validation.results[0]!.message).toBe('passed (1 step, 7 checks)');
    expect(linesOf(validation)).toEqual(['every change found on 8 places is checked']);
  }, 60_000);

  test('an app that follows a change of address is not loaded again for each screen, and gives the same', async () => {
    const loaded = await run(['pay']);
    const times = visits('/orders/O-1');
    const followed = await run(['pay'], { roles: { cashier: { query: { follow: '1' } }, owner: {} } });
    expect(linesOf(followed).slice(0, -1)).toEqual(linesOf(loaded).slice(0, -1));
    expect(visits('/orders/O-1?follow=1')).toBeLessThan(times);
  }, 60_000);

  test('a figure under one heading is not checked by the same one under another', async () => {
    expect(linesOf(await run(['half']))).toContain('changed and not checked, /orders/O-1, tab "Payments" in the row of "O-1": "Owes: $ 0" (was "$ 90")');
  }, 60_000);

  test('what was there before is looked at once for the flows of one role', async () => {
    const validation = await run(['pay', 'pay-other']);
    expect(visits('/prices')).toBe(3);
    expect(linesOf(validation)).toContain('changed and not checked, /orders/O-2, tab "Payments" in the row of "O-2": "Owes: $ 0" (was "$ 25")');
    expect(linesOf(validation)).toContain('changed and not checked, /orders/O-1, tab "Payments" in the row of "O-1": "Owes: $ 0" (was "$ 90")');
  }, 60_000);

  test('nothing is looked at without a reset, for a flow that writes nothing, is approved or fails', async () => {
    expect(linesOf(await run(['pay'], { reset: undefined }))).toEqual([]);
    expect(visits('/prices')).toBe(0);
    for (const id of ['looks', 'approved']) {
      const validation = await run([id]);
      expect(validation.results[0]!.status).toBe('passed');
      expect(linesOf(validation)).toEqual([]);
      expect(visits('/prices')).toBe(0);
    }
    const { results, text } = await run(['wrong']);
    expect(results[0]).toMatchObject({ status: 'failed', changed: [] });
    expect(text).not.toContain('looked at');
  }, 60_000);

  test('a flow still passes when the screens cannot be looked at', async () => {
    breaks = true;
    const validation = await run(['pay']).finally(() => (breaks = false));
    expect(validation.results[0]!.status).toBe('passed');
    expect(linesOf(validation)).toEqual([expect.stringMatching(/^could not look at what it changes: The reset request .+ failed \(status 500\)/)]);
  }, 60_000);
});

test('the message at the end is told also when the result is in a row', async () => {
  const { text } = await run(['pay']);
  expect(text).toContain('new and not checked, at the end: message "Payment PG-906 recorded" (a "row" leaves it out: expect the message here, and look at the row in "checks")');
}, 60_000);

test('a text that was there before says where it belongs when the task must leave it', async () => {
  const { results } = await run(['stays']);
  expect(results[0]!.message).toBe('the expected text "Bram Kestrel" is already there before the first step, so it proves nothing. What the task must leave as it is goes in "still"');
}, 60_000);
