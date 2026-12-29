import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { explore, launchBrowser, report, type ExploreResult } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve } from './serve.ts';

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
});
afterAll(() => browser.close());

const run = async (route: string, config: Record<string, unknown> = {}, dir = join(fixtureDir('fields-app'), 'uiatlas')) => {
  const server = await serve('fields-app');
  const baseUrl = server.origin;
  const result = await explore(project(dir, { baseUrl, routes: [route], ...config }), { browser });
  await server.close();
  return result;
};
const listed = (result: ExploreResult) => result.controls.map((c) => `${c.kind} ${c.name}`).sort();

test('a box that counts is given a number, whatever it is called', async () => {
  expect(listed(await run('/numbers.html'))).toContain('button Finish');
}, 60_000);

test('a later step that takes nothing is reported, though the same button got through the one before', async () => {
  const result = await run('/stuck.html');
  expect(result.rejected).toEqual([expect.objectContaining({ button: 'Next', error: expect.stringContaining('Voucher') })]);
}, 60_000);

describe('a field marked as required', () => {
  test('is named without the mark, and known by the name the browser gives it too', async () => {
    const result = await run('/marker.html');
    const [mail, phone] = ['Email', 'Phone'].map((name) => result.controls.find((c) => c.name === name)!);
    expect(mail!.samples).toEqual(['Email', '*Email']);
    expect(phone!.samples).toEqual(['Phone', 'Phone *']);
    const empty = { version: '1' as const, files: 0, unreadable: [], controls: [] };
    const made = report(project('.'), empty, result).screens.flatMap((screen) => screen.controls);
    expect(made.find((c) => c.name === 'Email')!.aliases).toEqual(['*Email']);
  }, 60_000);
});

test('the calendar a date field opens when clicked is looked through', async () => {
  expect(listed(await run('/date.html'))).toEqual(expect.arrayContaining(['button Next month', 'button This year']));
}, 60_000);

test('two popups that ask different things keep their answers apart', async () => {
  const result = await run('/confirm.html');
  expect(result.controls.filter((c) => c.name === 'No')).toHaveLength(2);
}, 60_000);

test('what draws an open list is not a control', async () => {
  const result = await run('/list.html');
  expect(listed(result)).toEqual(['combobox Client']);
}, 60_000);

test('a handler that does nothing makes nothing a button', async () => {
  const names = listed(await run('/title.html'));
  expect(names).not.toContain('button Year end dinner');
  expect(names).toEqual(expect.arrayContaining(['button Open the card', 'button Card opened']));
}, 60_000);

test('the button that says who is signed in is one for every role', async () => {
  const result = await run('/account.html', { roles: { boss: { query: { as: 'boss' } }, clerk: { query: { as: 'clerk' } } } });
  const users = result.controls.filter((c) => c.kind === 'button');
  expect(users.map((c) => [c.roles.slice().sort(), c.samples.slice().sort()])).toEqual([[['boss', 'clerk'], ['Gloria Diaz', 'Julian Mesa']]]);
  expect(result.controls.filter((c) => c.kind === 'menuitem')).toHaveLength(1);
}, 60_000);

test('a role is credited only with what it reaches while signed in, by paths that work for it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'uiatlas-session-'));
  const server = await serve('fields-app');
  await writeFile(join(dir, 'admin.json'), JSON.stringify({ cookies: [], origins: [{ origin: server.origin, localStorage: [{ name: 'session', value: 'ok' }] }] }));
  const config = { baseUrl: server.origin, routes: ['/enter', '/quote', '/events'], roles: { admin: { storageState: 'admin.json' }, visitor: {} } };
  const result = await explore(project(dir, config), { browser });
  await server.close();
  await rm(dir, { recursive: true, force: true });
  const of = (name: string) => result.controls.find((c) => c.name === name)!;
  expect(of('Ask for a quote').roles).toEqual(['visitor']);
  expect(of('Send the quote').roles).toEqual(['visitor']);
  expect(of('New event').roles).toEqual(['admin']);
  expect(of('New event').reach![0]).toEqual({ goto: '/events' });
  expect(result.failures).toEqual([]);
}, 90_000);

test('days are tried further and further ahead, and a date in a message is no number', async () => {
  expect(listed(await run('/far.html'))).toContain('button Finish');
}, 90_000);

test('what shows under the pointer once a date has a value is found', async () => {
  expect(listed(await run('/clear.html'))).toContain('button Empty');
}, 60_000);
