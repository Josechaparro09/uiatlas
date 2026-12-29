import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { explore, launchBrowser, scan } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir, serve } from './serve.ts';

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
});
afterAll(() => browser.close());

const dir = join(fixtureDir('source-checks-app'), 'uiatlas');

const run = async (route: string) => {
  const server = await serve('source-checks-app');
  const result = await explore(project(dir, { baseUrl: server.origin, routes: [route], source: ['../src'] }), { browser });
  await server.close();
  return result;
};

test('a refusal that moves the fields is still a refusal', async () => {
  const result = await run('/banner.html');
  expect(result.controls.map((c) => c.name)).toContain('Print booking');
}, 60_000);

test('a check letter is found by running the check of the source, in markup', async () => {
  const result = await run('/member.html');
  expect(result.controls.map((c) => c.name)).toContain('Print card');
}, 60_000);

test('the rules of a screen are those of the file that shows its words, not of every field named alike', async () => {
  const result = await run('/parcel.html');
  expect(result.controls.map((c) => c.name)).toContain('Show route');
}, 60_000);

test('a box that asks for a time by its placeholder is given one', async () => {
  const result = await run('/hours.html');
  expect(result.controls.map((c) => c.name)).toContain('Publish hours');
}, 60_000);

test('a choice is made where it is drawn, not on the list that only reads it out', async () => {
  const result = await run('/levels.html');
  expect(result.controls.map((c) => c.name)).toContain('Print badge');
  expect(result.failures).toEqual([]);
}, 60_000);

test('the screen left behind is not taken for the one that is still loading', async () => {
  const result = await run('/');
  expect(result.controls.map((c) => c.name)).toEqual(expect.arrayContaining(['Export reports', 'Export staff']));
  expect(result.failures).toEqual([]);
}, 60_000);

test('parts that must add up to a figure are given it between them', async () => {
  const result = await run('/shares.html');
  expect(result.controls.map((c) => c.name)).toContain('Apply split');
}, 60_000);

test('the field that repeats another takes its value, and the first keeps what suits it', async () => {
  const result = await run('/repeat.html');
  expect(result.controls.map((c) => c.name)).toContain('Open workspace');
}, 60_000);

test('pages loaded by a glob are part of the app', async () => {
  const result = await scan(project(dir, { source: ['../src'] }));
  expect(result.controls.filter((c) => !c.reachable)).toEqual([]);
});
