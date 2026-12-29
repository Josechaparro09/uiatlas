// Random wizards from fixed seeds; see forms/generate.ts. Each must be walked to the message it ends
// with, with every control of every step in the map.
import { createServer } from 'node:http';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { explore, launchBrowser } from '../src/index.ts';
import { expected, generate, page } from './forms/generate.ts';
import { project } from './project.ts';

// A drawer with neutral words, a dialog with dates, a sticky bar outside <main> and a form with
// a calendar. Few, so that the suite stays quick.
const SEEDS = [11, 21, 5, 29];

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
});
afterAll(() => browser.close());

describe('generated forms', () => {
  test.each(SEEDS)('seed %i is walked to the end', async (seed) => {
    const spec = generate(seed);
    const server = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(page(spec));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const result = await explore(project(`forms-${seed}`, { baseUrl, limits: { depth: 8 } }), { browser });
    server.close();
    const names = new Set(result.controls.flatMap((control) => control.samples));
    expect(expected(spec).filter((name) => !names.has(name))).toEqual([]);
  }, 60_000);
});
