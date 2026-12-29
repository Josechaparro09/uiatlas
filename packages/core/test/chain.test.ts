import { join } from 'node:path';
import { expect, test } from 'vitest';
import { constraints, type SourceRules } from '../src/scan/constraints.ts';
import { project } from './project.ts';
import { fixtureDir } from './serve.ts';

let found: Promise<SourceRules> | undefined;
const source = () => (found ??= constraints(project(join(fixtureDir('source-checks-app'), 'uiatlas'), { source: ['../chain'] })));

// What the checks tied to a field say of a value.
async function said(key: string, value: string, others: Record<string, string> = {}) {
  const judges = (await source()).rules.filter((rule) => rule.keys.includes(key)).flatMap((rule) => rule.judges);
  return Promise.all(judges.map(async (judge) => (new Function(judge.code)() as (value: string, values: object) => unknown)(value, { ...others, [key]: value })));
}

test('the one function taken from a module runs with the check that calls it', async () => {
  expect(await said('badge', '1236')).not.toEqual([]);
  await expect(said('badge', '1235')).rejects.toThrow('No');
});

test('what a module fills a table with is run too', async () => {
  expect(await said('rank', 'B')).not.toEqual([]);
  await expect(said('rank', 'A')).rejects.toThrow('No');
});

test('a validation map that hands a value to a helper is a check of that value', async () => {
  expect(await said('note', 'abc')).toContain('Too short');
});

test('what a box says of its own validity is a check of it', async () => {
  expect(await said('serial', '1236')).toContain('');
  expect(await said('serial', '1235')).toContain('No');
});

test('fields made by a local function, under a native label or one of two labels go by their names', async () => {
  const { labels } = await source();
  expect(labels.get('grand total')).toEqual(['total']);
  expect(labels.get('first part')).toEqual(['one']);
  expect(labels.get('serial number')).toEqual(['serial']);
  expect([labels.get('container number'), labels.get('plate')]).toEqual([['note'], ['note']]);
});

test('the constant a check looks a value up in says what the value may be', async () => {
  const judges = (await source()).rules.flatMap((rule) => rule.judges);
  expect(judges.find((judge) => judge.domains?.zone)?.domains?.zone).toEqual(['North', 'South']);
  expect(judges.find((judge) => judge.domains?.group)?.domains?.group).toEqual(['Infants', 'Juniors']);
  expect(judges.flatMap((judge) => judge.words ?? [])).toEqual(expect.arrayContaining(['41', '72']));
});
