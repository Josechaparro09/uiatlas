import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { explore, launchBrowser } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve } from './serve.ts';

const browser = await launchBrowser();
const module = await readFile(join(fixtureDir('slow-app'), 'slow.js'), 'utf8');
// The module takes longer than a page is normally waited for, and the data a little more.
const server = await serve('slow-app', (request, response) => {
  const answer = (after: number, type: string, body: string) => {
    setTimeout(() => response.writeHead(200, { 'content-type': type }).end(body), after);
    return true;
  };
  if (request.url === '/slow.js') return answer(4500, 'text/javascript', module);
  if (request.url === '/data') return answer(500, 'text/plain', 'ok');
  return false;
});
afterAll(() => Promise.all([browser.close(), server.close()]));

test('time spent loading modules is not taken from the time the page has to show its data', async () => {
  const app = project(join(fixtureDir('slow-app'), 'uiatlas'), { baseUrl: server.origin, source: ['..'] });
  const told: string[] = [];
  const result = await explore(app, { browser, progress: { every: 1000, tell: (line) => told.push(line) } });
  expect(told[0]).toMatch(/^exploring: \d+s, \d+ actions done, \d+ left to try$/);
  expect(result.controls.map((c) => c.id)).toEqual(['home.ready']);
}, 40_000);
