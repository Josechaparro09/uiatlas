import { join } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { report, scan, type ExploreResult, type ScanResult } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir } from './serve.ts';

const config = project(join(fixtureDir('named-app'), 'uiatlas'), { source: ['../src'] });

const nothingSeen: ExploreResult = {
  version: '1',
  baseUrl: 'http://localhost:1',
  screens: [{ id: 'home', path: '/', title: 'Home' }],
  controls: [],
  blocked: [],
  actions: 0,
  limit: { hit: null, queued: [] },
  failures: [],
};

describe('names given by props', () => {
  let result: ScanResult;
  beforeAll(async () => {
    result = await scan(config);
  });

  test('come from "text" and "title" as they do from content', () => {
    const listed = result.controls.map((control) => `${control.kind} ${control.name}`);
    expect(listed).toEqual(expect.arrayContaining(['menuitem Sign out', 'other Overview', 'checkbox Signed', 'button Back']));
  });

  test('a library field that only says what to type in it is a text field', () => {
    expect(result.controls.map((control) => `${control.kind} ${control.name}`)).toContain('textbox Search exam');
  });

  test('a step that was not reached is reported with every text that is named there', () => {
    const { coverage, summary } = report(config, result, nothingSeen);
    const behind = (condition: string) => coverage.behind!.find((item) => item.condition === condition)?.names ?? [];
    expect(behind('step === 1')).toEqual(['Search exam', 'Signed', 'Back']);
    expect(behind('step === 2')).toEqual(['Day', 'Previous month', 'Next month', 'Year', 'Month']);
    for (const name of ['Back', 'Search exam', 'Previous month', 'Next month', 'Year']) expect(summary).toContain(`"${name}"`);
  });
});
