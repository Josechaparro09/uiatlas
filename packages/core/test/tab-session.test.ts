import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { explore, launchBrowser, validate, walk, type Control, type Project } from '../src/index.ts';
import { project } from './project.ts';
import { serve } from './serve.ts';

const browser = await launchBrowser();
const server = await serve('tab-session-app');
let app: Project;
let dir: string;

const control = (id: string, name: string, roles: string[], path = '/'): Control => ({ id, kind: 'button', name, roles, origin: 'inferred', reach: [{ goto: path }] });

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'uiatlas-tab-session-'));
  await mkdir(join(dir, 'screens'));
  await mkdir(join(dir, 'flows'));
  const write = (file: string, content: object) => writeFile(join(dir, file), JSON.stringify(content));
  for (const user of ['admin', 'clerk']) {
    await write(`${user}.state.json`, { cookies: [], origins: [{ origin: server.origin, localStorage: [], sessionStorage: [{ name: 'user', value: user }] }] });
  }
  await write('screens/home.json', { version: '1', id: 'home', path: '/', title: 'Lockers', controls: [control('home.free', 'Free locker 7', ['admin']), control('home.sign-out', 'Sign out', ['admin', 'clerk'])] });
  await write('screens/sign-in.json', { version: '1', id: 'sign-in', path: '/sign-in', title: 'Sign in', controls: [control('sign-in.forgot', 'Forgot my code', ['visitor'], '/sign-in')] });
  await write('flows/home.free.json', { version: '1', id: 'home.free', goal: 'Free a locker', role: 'admin', status: 'draft', start: '/', steps: [{ click: 'home.free' }], expect: { text: 'Locker 7: free' } });
  app = project(dir, { baseUrl: server.origin, roles: { admin: { storageState: 'admin.state.json' }, clerk: { storageState: 'clerk.state.json' }, visitor: {} } });
});
afterAll(async () => {
  await browser.close();
  await server.close();
  await rm(dir, { recursive: true, force: true });
});

test('walks each role signed in as its saved session says, though the app keeps it only for the tab', async () => {
  const result = await walk(app, { browser, patience: 600 });
  expect(result.text).not.toMatch(/Not shown|Way fails/);
  expect(result.ok).toBe(true);
}, 60_000);

test('starts a flow signed in, without what an earlier page of the tab left', async () => {
  const { results } = await validate(app, { browser });
  expect(results).toEqual([expect.objectContaining({ status: 'passed' })]);
}, 60_000);

test('explores as each role, and knows that signing out ended the session', async () => {
  const result = await explore(app, { browser });
  const roles = Object.fromEntries(result.controls.map((each) => [each.name, [...each.roles].sort()]));
  expect(roles).toEqual({ 'Free locker 7': ['admin'], 'Sign out': ['admin', 'clerk'], 'Forgot my code': ['visitor'] });
}, 60_000);
