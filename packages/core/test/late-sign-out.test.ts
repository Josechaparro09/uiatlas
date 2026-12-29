import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { explore, launchBrowser } from '../src/index.ts';
import { project } from './project.ts';
import { serve } from './serve.ts';

const browser = await launchBrowser();
// Longer than a network is waited for to be quiet.
const server = await serve('late-signout-app', (request, response) => {
  if (!request.url!.startsWith('/code.js')) return false;
  setTimeout(() => response.writeHead(200, { 'content-type': 'text/javascript' }).end(''), 5500);
  return true;
});
afterAll(() => Promise.all([browser.close(), server.close()]));

test.each([
  ['after a timer', 'timer'],
  ['after code that loads slowly', 'code'],
])('a role is not credited with what it is sent to after signing out, when that is %s', async (_, wait) => {
  const dir = await mkdtemp(join(tmpdir(), 'uiatlas-late-'));
  await writeFile(join(dir, 'admin.json'), JSON.stringify({ cookies: [], origins: [{ origin: server.origin, localStorage: [{ name: 'session', value: 'ok' }] }] }));
  const config = { baseUrl: server.origin, routes: [`/${wait}/enter`, `/${wait}/quote`, `/${wait}/events`], roles: { admin: { storageState: 'admin.json' }, visitor: {} } };
  const result = await explore(project(dir, config), { browser });
  await rm(dir, { recursive: true, force: true });
  const roles = Object.fromEntries(result.controls.map((c) => [c.name, c.roles]));
  expect(roles).toMatchObject({ 'Ask for a quote': ['visitor'], 'Send the quote': ['visitor'], 'New event': ['admin'] });
  expect(result.failures).toEqual([]);
}, 90_000);
