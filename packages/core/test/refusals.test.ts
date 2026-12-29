import { join } from 'node:path';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { explore, launchBrowser } from '../src/index.ts';
import { constraints } from '../src/scan/constraints.ts';
import { project } from './project.ts';
import { fixtureDir, serve } from './serve.ts';

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
});
afterAll(() => browser.close());

test.each([
  ['a complaint in red, shown before the form is sent, is heard', '/red.html', 'Print slip'],
  ['a figure that parts must add up to is shared between the boxes for numbers', '/weights.html', 'Apply weights'],
  ['a day weeks ahead is picked by turning to its month', '/visit.html', 'Print visit'],
  ['a figure with only two buttons to change it is raised to the least written by it', '/counter.html', 'Print roster'],
])('%s', async (_, route, shown) => {
  const server = await serve('refusals-app');
  const result = await explore(project(join(fixtureDir('refusals-app'), 'uiatlas'), { baseUrl: server.origin, routes: [route] }), { browser });
  await server.close();
  expect(result.controls.map((control) => control.name)).toContain(shown);
}, 60_000);

test('conditions joined as what a button waits for are read one by one', async () => {
  const config = { source: ['../waits.js'] };
  const { rules } = await constraints(project(join(fixtureDir('refusals-app'), 'uiatlas'), config));
  expect(rules.flatMap((rule) => rule.judges.map((judge) => judge.reads))).toEqual([['policy'], ['policy'], ['phone']]);
});

test('a condition that says what is wrong is not taken for one that must hold', async () => {
  const config = { source: ['../said.js'] };
  const { rules } = await constraints(project(join(fixtureDir('refusals-app'), 'uiatlas'), config));
  expect(rules.flatMap((rule) => rule.judges).filter((judge) => judge.kind === 'holds')).toEqual([]);
});

test('fields that the source weighs against each other are chosen together', async () => {
  const server = await serve('refusals-app');
  const config = { baseUrl: server.origin, routes: ['/shift.html'], source: ['../shift.js'] };
  const result = await explore(project(join(fixtureDir('refusals-app'), 'uiatlas'), config), { browser });
  await server.close();
  expect(result.controls.map((control) => control.name)).toContain('Print shift');
}, 60_000);
