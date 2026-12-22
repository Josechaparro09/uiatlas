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
    expect(await uiatlas('--help')).toMatchObject({ code: 0, out: expect.stringContaining('Usage: uiatlas <command>') });
    expect(await uiatlas('find')).toMatchObject({ code: 1, err: expect.stringContaining('Unknown command "find"') });
  });

  test('reports a problem without a stack trace', async () => {
    const result = await uiatlas('scan', '--dir', join(dir, 'missing'));
    expect(result.code).toBe(1);
    expect(result.err).toContain('Cannot read');
    expect(result.err).not.toMatch(/\n\s+at /);
    expect((await uiatlas('report', '--dir', dir)).err).toContain('Run "uiatlas scan" first');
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
});
