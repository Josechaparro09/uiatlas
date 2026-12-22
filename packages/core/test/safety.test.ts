import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { explore, launchBrowser, type ExploreResult } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve, type FixtureServer, type Handler } from './serve.ts';

let browser: Browser;
let evil: FixtureServer;
beforeAll(async () => {
  [browser, evil] = await Promise.all([launchBrowser(), serve()]);
});
afterAll(() => Promise.all([browser.close(), evil.close()]));

const handler: Handler = (request, response) => {
  const path = request.url!;
  if (path === '/redirect' || path === '/hop') response.writeHead(302, { location: `${evil.origin}${path}` }).end();
  else if (path === '/file') response.writeHead(200, { 'content-disposition': 'attachment' }).end('data');
  else return false;
  return true;
};

async function run(writes: 'block' | 'allow', actions = 100) {
  const app = await serve('unsafe-app', handler);
  const config = { baseUrl: app.origin, routes: [`/?evil=${encodeURIComponent(evil.origin)}`], writes, limits: { actions } };
  const result = await explore(project(fixtureDir('.'), config), { browser });
  await app.close();
  return { app, result };
}

describe('safety', () => {
  let app: FixtureServer;
  let result: ExploreResult;
  beforeAll(async () => {
    ({ app, result } = await run('block'));
  }, 30_000);
  const blocked = () => result.blocked.map((b) => `${b.method} ${b.url.replace(evil.origin, 'EVIL').replace(app.origin, 'APP')}: ${b.reason}`);

  test('nothing reaches an origin that is not allowed', () => {
    expect(evil.log).toEqual([]);
    expect(blocked()).toEqual(
      expect.arrayContaining([
        'GET http://evil.invalid/pixel.png: origin not allowed',
        'GET EVIL/boot: origin not allowed',
        'GET EVIL/leak?v=: origin not allowed',
        'POST EVIL/beacon: origin not allowed',
        'GET EVIL/popup: origin not allowed',
        'GET EVIL/hop: origin not allowed',
        'GET EVIL/redirect: origin not allowed',
      ]),
    );
    expect(blocked().some((line) => line.startsWith('WEBSOCKET ws://127.0.0.1') && line.endsWith('origin not allowed'))).toBe(true);
  });

  test('writes are aborted and counted', () => {
    expect(app.log.filter((line) => line.startsWith('POST'))).toEqual([]);
    expect(blocked()).toContain('POST APP/save: writes are blocked');
    expect(result.blocked.every((b) => b.count >= 1)).toBe(true);
  });

  test('dialogs are dismissed and service workers never start', () => {
    expect(app.log.filter((line) => line.includes('/confirmed') || line.includes('/sw.js'))).toEqual([]);
  });

  test('writes reach the app only when the config allows them', async () => {
    // The fourth action is the button that posts.
    const allowed = await run('allow', 4);
    expect(allowed.app.log).toContain('POST /save');
    expect(evil.log).toEqual([]);
  }, 30_000);

  test('its own browser cannot look up hosts that are not allowed', async () => {
    const own = await launchBrowser(undefined, [evil.origin]);
    const page = await own.newPage();
    await expect(page.goto(evil.origin.replace('127.0.0.1', 'localhost'))).rejects.toThrow('ERR_NAME_NOT_RESOLVED');
    // The failed page is still loading its error screen, so the allowed one gets a page of its own.
    await (await own.newPage()).goto(evil.origin);
    await own.close();
  }, 30_000);

  test('says so when the app cannot be opened', async () => {
    const config = project(fixtureDir('.'), { baseUrl: 'http://127.0.0.1:1' });
    await expect(explore(config, { browser })).rejects.toThrow('No page of http://127.0.0.1:1 could be opened');
  }, 30_000);

  test('refuses to start when the address of the app is not allowed', async () => {
    const config = project(fixtureDir('.'), { baseUrl: 'http://localhost:1', allow: ['http://localhost:2'] });
    await expect(explore(config, { browser })).rejects.toThrow('not in "allow"');
  });
});
