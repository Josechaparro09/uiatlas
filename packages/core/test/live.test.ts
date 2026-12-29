import { afterAll, describe, expect, test } from 'vitest';
import { explore, launchBrowser, type ExploreResult } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve } from './serve.ts';

const browser = await launchBrowser();
afterAll(() => browser.close());

async function explored(app: string, config: Record<string, unknown> = {}, kept?: number): Promise<ExploreResult> {
  const server = await serve(app);
  try {
    return await explore(project(`${fixtureDir(app)}/uiatlas`, { baseUrl: server.origin, ...config }), { browser, ...(kept ? { kept } : {}) });
  } finally {
    await server.close();
  }
}

const named = (result: ExploreResult, name: string) => result.controls.find((control) => control.name === name)!;
const ids = (result: ExploreResult) => result.controls.map((control) => control.id).sort();

describe('the live engine', () => {
  test('finds what a replay finds, and every recorded way holds in a clean page', async () => {
    const config = { source: ['../src', '../index.html'], routes: ['/items'], roles: { admin: { query: { role: 'admin' } }, viewer: { query: { role: 'viewer' } } } };
    const [fresh, live] = [await explored('tsx-app', config), await explored('tsx-app', { ...config, engine: 'live' })];
    expect(ids(live)).toEqual(ids(fresh));
    expect(live.controls.map((control) => [control.id, control.roles])).toEqual(expect.arrayContaining(fresh.controls.map((control) => [control.id, control.roles])));
    expect(live.failures).toEqual([]);
    expect(live.paths!.notConfirmed).toBe(0);
    expect(live.paths!.exploring + live.paths!.again + live.paths!.shared).toBeGreaterThan(10);
    expect(fresh.paths).toBeUndefined();
  }, 90_000);

  test('records the way that was really taken for what only a page gone on with shows', async () => {
    // One kept page, so that the panel is opened on the page that was told to remember.
    const result = await explored('live-app', { engine: 'live' }, 1);
    expect(result.controls.map((control) => control.name)).toEqual(expect.arrayContaining(['Remember me', 'Open panel', 'Plain', 'Write a note', 'Keep note', 'Read the note']));
    const only = named(result, 'Only if remembered');
    expect(only.reach).toEqual([{ goto: '/' }, { click: named(result, 'Remember me').id }, { click: named(result, 'Open panel').id }]);
    expect(result.paths!.notConfirmed).toBe(0);
    expect(result.failures).toEqual([]);
  }, 60_000);
});
