import { join } from 'node:path';
import { expect, test } from 'vitest';
import { scan } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir } from './serve.ts';

test('a list written in the code gives one control for each item, however it reaches the screen', async () => {
  const found = await scan(project(join(fixtureDir('lists-app'), 'uiatlas'), { source: ['../src'] }));
  // A list mapped where it is written stays one entry that holds every name.
  expect(found.controls.filter((c) => c.nameOptions).map((c) => c.nameOptions)).toEqual([['Week', 'Month']]);
  expect(found.controls.filter((c) => c.name !== null).map((c) => `${c.kind} ${c.name}`).sort()).toEqual([
    'menuitem Archive',
    'menuitem Duplicate',
    'other At the desk',
    'other Card',
    'other Details',
    'other History',
    'other Transfer',
  ]);
  // Items that cannot be read are one entry that says where they come from.
  expect(found.controls.filter((c) => c.name === null && !c.nameOptions).map((c) => c.nameExpression)).toEqual(['each of extra']);
});
