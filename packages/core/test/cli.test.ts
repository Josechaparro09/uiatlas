import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { fixtureDir, serve, type FixtureServer } from './serve.ts';

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));

function uiatlas(...args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((done) => {
    execFile(process.execPath, [CLI, ...args], (error, out, err) => done({ code: error ? Number(error.code) : 0, out, err }));
  });
}

let dir: string;
let server: FixtureServer;
beforeAll(async () => {
  [dir, server] = await Promise.all([mkdtemp(join(tmpdir(), 'uiatlas-')), serve('vanilla-app')]);
  const config = { version: '1', baseUrl: server.origin, allow: [server.origin], source: [fixtureDir('vanilla-app')], limits: { actions: 2 } };
  await writeFile(join(dir, 'config.json'), JSON.stringify(config));
});
afterAll(() => Promise.all([server.close(), rm(dir, { recursive: true, force: true })]));

// Each call starts a new Node process, which is slow while browsers run beside it.
describe('command line', { timeout: 30_000 }, () => {
  test('explains itself', async () => {
    const [help, unknown] = await Promise.all([uiatlas('--help'), uiatlas('map')]);
    expect(help).toMatchObject({ code: 0, out: expect.stringContaining('Usage: uiatlas <command>') });
    expect(unknown).toMatchObject({ code: 1, err: expect.stringContaining('Unknown command "map"') });
  });

  test('reports a problem without a stack trace', async () => {
    const [result, early] = await Promise.all([uiatlas('scan', '--dir', join(dir, 'missing')), uiatlas('report', '--dir', dir)]);
    expect(result.code).toBe(1);
    expect(result.err).toContain('Cannot read');
    expect(result.err).not.toMatch(/\n\s+at /);
    expect(early.err).toContain('Run "uiatlas scan" first');
  });

  test('scans, explores and writes the map', async () => {
    await expect(uiatlas('scan', '--dir', dir)).resolves.toMatchObject({ code: 0, out: expect.stringContaining('Found 12 controls') });
    await expect(uiatlas('explore', '--dir', dir)).resolves.toMatchObject({ code: 0, err: '' });
    const reported = await uiatlas('report', '--dir', dir);
    expect(reported).toMatchObject({ code: 0, out: expect.stringContaining('button "Secret" - inside condition `window.neverTrue`') });
    expect(await readdir(join(dir, 'screens'))).toEqual(['home.json']);
    const coverage = JSON.parse(await readFile(join(dir, 'coverage.json'), 'utf8'));
    expect(coverage.totals.code.total).toBe(12);
  });

  test('sets up a project, finds controls and validates, with notes applied', async () => {
    const own = join(dir, 'project');
    await writeFile(join(dir, 'notes.json'), JSON.stringify({ version: '1', controls: { 'home.theme': { id: 'home.colors' } } }));
    const [agent, url, reported] = await Promise.all([
      uiatlas('init', '--url', server.origin, '--dir', own, '--agent', 'other'),
      uiatlas('init', '--dir', own),
      uiatlas('report', '--dir', dir),
    ]);
    expect(agent).toMatchObject({ code: 1, err: expect.stringContaining('Unknown agent') });
    expect(url).toMatchObject({ code: 1, err: expect.stringContaining('--url') });
    expect(reported.code).toBe(0);
    const [found, none, empty, unknown] = await Promise.all([
      uiatlas('find', 'theme', '--dir', dir),
      uiatlas('find', 'pizza', '--dir', dir, '--json'),
      uiatlas('validate', '--dir', dir),
      uiatlas('validate', 'nope', '--dir', dir),
    ]);
    expect(found).toMatchObject({ code: 0, out: expect.stringContaining('home.colors button "Theme"') });
    expect(none).toMatchObject({ code: 0, out: expect.stringContaining('"controls":[]') });
    expect(empty).toMatchObject({ code: 0, out: expect.stringContaining('No flows in') });
    expect(unknown).toMatchObject({ code: 1, err: expect.stringContaining('There is no flow "nope"') });
  });
});
