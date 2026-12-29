import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { report, scan, type ExploredControl, type ExploreResult, type ScanControl, type ScanResult } from '../src/index.ts';
import { project } from './project.ts';
import { fixtureDir } from './serve.ts';

describe('names passed as props', () => {
  test('are read by the shape of the prop, over placeholders, help and state texts', async () => {
    const result = await scan(project(join(fixtureDir('props-app'), 'uiatlas'), { source: ['../'] }));
    expect(result.controls.map((c) => `${c.kind} ${c.name ?? (c.nameExpression ? `{${c.nameExpression}}` : `? ${c.hint ?? ''}`)}`)).toEqual([
      'textbox Full name',
      'checkbox Accept the terms',
      'checkbox Email alerts',
      'combobox Country',
      'date Start date',
      'button Download report',
      'button Delete row',
      'button Upload file',
      'textbox Reference',
      'checkbox Gift wrapping',
      'textbox Quantity',
      'textbox Promo code',
      'checkbox ? ',
      'checkbox ? name="newsletter"',
      'menuitem Check in',
      'textbox {rows.title}',
    ]);
  });
});

const code = (more: Partial<ScanControl>): ScanControl => ({
  kind: 'checkbox',
  name: null,
  file: 'src/form.tsx',
  line: 1,
  conditions: [],
  repeated: false,
  reachable: true,
  ...more,
});
const seen = (id: string, name: string | null, screen: string, kind: ExploredControl['kind'] = 'checkbox'): ExploredControl => ({
  id,
  screen,
  layer: null,
  kind,
  name,
  samples: name === null ? [] : [name],
  roles: ['user'],
  disabled: false,
});
const explored = (controls: ExploredControl[]): ExploreResult => ({
  version: '1',
  baseUrl: 'http://localhost:1',
  screens: [
    { id: 'order', path: '/order', title: 'Order' },
    { id: 'people', path: '/people', title: 'People' },
  ],
  controls,
  blocked: [],
  actions: 0,
  limit: { hit: null, queued: [] },
  failures: [],
});
const scanned = (controls: ScanControl[]): ScanResult => ({ version: '1', files: 1, unreadable: [], controls });
const config = project('uiatlas', { source: ['../src'] });

describe('a control with no name in the code', () => {
  const save = code({ kind: 'button', name: 'Save order', line: 1 });
  const elsewhere = seen('people.unnamed-1', null, 'people');

  test('is unreached, not uncertain, when only another screen has one like it', () => {
    const { coverage } = report(
      config,
      scanned([save, code({ line: 2, conditions: ['step === 2'] }), code({ line: 3, conditions: ['step === 2'] })]),
      explored([seen('order.save-order', 'Save order', 'order', 'button'), elsewhere]),
    );
    expect(coverage.uncertain).toEqual([]);
    expect(coverage.unreached.map((c) => [c.line, c.reason])).toEqual([
      [2, 'inside condition `step === 2`'],
      [3, 'inside condition `step === 2`'],
    ]);
  });

  test('is said to have no name in the source, and computed only when it has an expression', () => {
    const { coverage, summary } = report(
      config,
      scanned([save, code({ line: 2, hint: 'name="gift"' }), code({ line: 3 }), code({ line: 4, nameExpression: 'label' })]),
      explored([seen('order.save-order', 'Save order', 'order', 'button'), seen('order.unnamed-1', null, 'order'), seen('order.unnamed-2', null, 'order')]),
    );
    const reasons = new Map(coverage.uncertain.flatMap((c) => (c.side === 'code' ? [[c.line, c.reason]] : [])));
    expect(reasons.get(2)).toBe('no name was found for it in the source, so it cannot be told which control it is');
    expect(summary).toContain('checkbox (no name found in the source, name="gift")');
    expect(summary).not.toMatch(/src\/form\.tsx:[23] .*computed/);
  });
});

describe('what components of a library are given', () => {
  test('names selects, fields of a group, tabs titled with elements and buttons given as text', async () => {
    const result = await scan(project(join(fixtureDir('kits-app'), 'uiatlas'), { source: ['../'] }));
    expect(result.controls.map((c) => `${c.kind} ${c.name ?? `{${c.nameExpression ?? ''}}`}`)).toEqual([
      'combobox Branch',
      'combobox Member',
      'combobox Size',
      'combobox Colour',
      'textbox Tags',
      'other Summary',
      'other History',
      'button Register loan',
      'button Send notice',
      'button Delete branch',
      'button Archive',
    ]);
  });
});
