import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { build, createServer, preview, type InlineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { explore, find, launchBrowser, report, scan, validate, type ExploreResult, type Report } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve } from './serve.ts';

// React is that of the demo, so that no dependency is added for this.
const modules = fileURLToPath(new URL('../../../demos/react/node_modules/', import.meta.url));
const config = (root: string): InlineConfig => ({
  root,
  configFile: false,
  logLevel: 'silent',
  resolve: { alias: { react: join(modules, 'react'), 'react-dom': join(modules, 'react-dom') } },
});
// The server says no to every code.
const api = {
  name: 'api',
  configureServer: (server: any) => void server.middlewares.use('/api/check', answer),
  configurePreviewServer: (server: any) => void server.middlewares.use('/api/check', answer),
};
function answer(_request: unknown, response: any) {
  response.setHeader('content-type', 'application/json');
  response.end('{"ok":false}');
}

let browser: Browser;
let temp: string;
beforeAll(async () => {
  [browser, temp] = await Promise.all([launchBrowser(), mkdtemp(join(tmpdir(), 'uiatlas-force-'))]);
}, 60_000);
afterAll(() => Promise.all([browser.close(), rm(temp, { recursive: true, force: true })]));

async function mapped(name: string, baseUrl: string) {
  const dir = join(temp, `${name}-${Math.random().toString(36).slice(2)}`, 'uiatlas');
  await mkdir(dir, { recursive: true });
  await cp(fixtureDir(name), join(dir, '..'), { recursive: true });
  const app = project(dir, { baseUrl, source: ['../'], limits: { forceTries: 300 } });
  const scanned = await scan(app);
  await writeFile(join(dir, 'scan.json'), JSON.stringify(scanned));
  return { app, scanned };
}

describe('forcing the states of a React app in development', () => {
  let result: ExploreResult;
  let output: Report;
  let dir: string;
  const requests: string[] = [];
  beforeAll(async () => {
    const server = await createServer({ ...config(fixtureDir('force-app')), plugins: [api], server: { port: 0 } });
    server.middlewares.use((request, _response, next) => (requests.push(`${request.method} ${request.url}`), next()));
    await server.listen();
    const baseUrl = server.resolvedUrls!.local[0]!.replace(/\/$/, '');
    const { app, scanned } = await mapped('force-app', baseUrl);
    result = await explore(app, { browser });
    output = report(app, scanned, result);
    dir = app.dir;
    await server.close();
  }, 120_000);
  const forced = () => result.forced!.controls.map((control) => control.name).sort();

  test('finds what only a state shows, also a step named by a string', () => {
    expect(forced()).toEqual(['Choose plan', 'Download invoice', 'Share receipt']);
    expect(result.forced!.controls.find((control) => control.name === 'Download invoice')!.state).toBe('Checkout state 1 = "paid"');
  });

  test('gets there by a real path where another value does it', () => {
    const invite = result.controls.find((control) => control.name === 'Invite teammates')!;
    expect(invite.reach?.map((step) => Object.keys(step)[0])).toEqual(['goto', 'fill', 'click']);
    expect(result.forced!.recovered).toBe(1);
  });

  test('lets nothing but reading out of the browser', () => {
    expect(result.forced!.blockedWrites).toBeGreaterThan(0);
    expect(requests.filter((line) => line.startsWith('POST'))).toEqual([]);
  });

  test('lists what has no way apart, outside the screens and the coverage', () => {
    expect(output.screens.flatMap((screen) => screen.controls.map((control) => control.name))).not.toContain('Choose plan');
    expect(output.coverage.forced!.map((control) => control.id)).toContain('home.choose-plan');
    expect(output.coverage.confirmed.map((item) => item.name)).not.toContain('Choose plan');
    expect(output.coverage.forced!.find((control) => control.name === 'Choose plan')!.source).toMatch(/main\.jsx:\d+$/);
    expect(output.summary).toContain('Exists, but no way to it was found');
  });

  test('is told by "find", and a flow that uses it is refused', async () => {
    await writeFile(join(dir, 'coverage.json'), JSON.stringify(output.coverage));
    await mkdir(join(dir, 'screens'), { recursive: true });
    for (const screen of output.screens) await writeFile(join(dir, 'screens', `${screen.id}.json`), JSON.stringify(screen));
    await mkdir(join(dir, 'flows'), { recursive: true });
    await writeFile(
      join(dir, 'flows', 'plan.json'),
      JSON.stringify({ version: '1', id: 'plan', goal: 'Choose a plan', role: 'user', status: 'draft', start: '/', steps: [{ click: 'home.choose-plan' }], expect: { text: 'x' } }),
    );
    expect((await find(dir, 'choose plan')).forced?.map((control) => control.id)).toEqual(['home.choose-plan']);
    const checked = await validate(project(dir), { browser });
    expect(checked.text).toContain('it exists, but no way to it was found');
  });
});

describe('where states cannot be forced', () => {
  test('a compiled build is skipped, saying so', async () => {
    const outDir = join(temp, 'built');
    const settings = { ...config(fixtureDir('force-app')), plugins: [api], build: { outDir, emptyOutDir: true }, preview: { port: 0 } };
    // The test runner says "test", which React's build reads as development.
    const environment = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    await build(settings);
    process.env.NODE_ENV = environment;
    const server = await preview(settings);
    const { app } = await mapped('force-app', server.resolvedUrls!.local[0]!.replace(/\/$/, ''));
    const result = await explore(app, { browser });
    await server.close();
    expect(result.forced).toMatchObject({ skipped: expect.stringContaining('compiled'), controls: [], tries: 0 });
    expect(result.controls.map((control) => control.name)).toContain('Redeem code');
  }, 90_000);

  test('a page without React is skipped, saying so', async () => {
    const server = await serve('noreact-app');
    const { app } = await mapped('noreact-app', server.origin);
    const result = await explore(app, { browser });
    await server.close();
    expect(result.forced).toMatchObject({ skipped: 'not a React app', controls: [] });
  }, 60_000);
});
