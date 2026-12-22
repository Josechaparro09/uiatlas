import { describe, expect, test } from 'vitest';
import { report, type ExploredControl, type ExploreResult, type ScanControl, type ScanResult } from '../src/index.ts';
import { project } from './project.ts';

const code = (name: string | null, more: Partial<ScanControl> = {}): ScanControl => ({
  kind: 'button',
  name,
  file: 'src/a.tsx',
  line: 1,
  conditions: [],
  repeated: false,
  reachable: true,
  ...more,
});
const seen = (id: string, name: string | null, more: Partial<ExploredControl> = {}): ExploredControl => ({
  id,
  screen: 'home',
  layer: null,
  kind: 'button',
  name,
  samples: name === null ? [] : [name],
  roles: ['user'],
  disabled: false,
  ...more,
});
const scanned = (controls: ScanControl[], unreadable: ScanResult['unreadable'] = []): ScanResult => ({ version: '1', files: 1, unreadable, controls });
const explored = (controls: ExploredControl[], hit: ExploreResult['limit']['hit'] = null): ExploreResult => ({
  version: '1',
  baseUrl: 'http://localhost:1',
  screens: [{ id: 'home', path: '/', title: 'Home' }],
  controls,
  blocked: [],
  actions: 0,
  limit: { hit, queued: [] },
  failures: [],
});
const config = project('uiatlas', { source: ['../src'] });

describe('report', () => {
  test('puts every control from either side in exactly one category', () => {
    const { coverage } = report(
      config,
      scanned([
        code('  Save ', { line: 1 }),
        code('Export', { line: 2, conditions: ['FLAGS.export'] }),
        code('Old', { line: 3, reachable: false }),
        code('Gone', { line: 4 }),
        code(null, { line: 5, nameExpression: '`Edit ${name}`', namePattern: '^edit .+$' }),
        code('Close', { line: 6 }),
        code('Close', { line: 7, conditions: ['dialog'] }),
        code(null, { line: 8, kind: 'link', nameExpression: 'title' }),
      ]),
      explored([
        seen('home.save', 'save'),
        seen('home.edit', null, { samples: ['Edit Ana', 'Edit Bo'] }),
        seen('home.close', 'Close'),
        seen('home.help', 'Help'),
        seen('home.first', 'First', { kind: 'link' }),
        seen('home.second', 'Second', { kind: 'link' }),
      ]),
    );
    expect(coverage.confirmed.map((c) => c.line)).toEqual([1, 5, 6]);
    expect(coverage.unreached.map((c) => [c.line, c.reason])).toEqual([
      [2, 'inside condition `FLAGS.export`'],
      [3, 'module never imported'],
      [4, 'unknown'],
    ]);
    expect(coverage.uncertain.map((c) => (c.side === 'code' ? c.line : c.id))).toEqual([7, 8, 'home.first', 'home.second']);
    expect(coverage.observed.map((c) => c.id)).toEqual(['home.help']);
    expect(coverage.totals).toEqual({
      code: { total: 8, confirmed: 3, unreached: 3, uncertain: 2 },
      browser: { total: 6, confirmed: 3, observed: 1, uncertain: 2 },
    });
    expect(coverage.percentage).toBe(37);
  });

  test('lets a control without any name take the only unnamed one, and lists values never seen', () => {
    const { coverage, summary } = report(
      config,
      scanned([
        code(null, { line: 1 }),
        code(null, { line: 2, nameExpression: 'format', nameOptions: ['CSV', 'PDF'] }),
      ]),
      explored([seen('home.unnamed-1', null), seen('home.csv', 'CSV')]),
    );
    expect(coverage.confirmed).toMatchObject([{ line: 1 }, { line: 2, unseen: ['PDF'] }]);
    expect(summary).toContain('src/a.tsx:2 button {format} - never seen: "PDF"');
  });

  test('doubts a computed name seen on another kind of control', () => {
    const { coverage } = report(
      config,
      scanned([code(null, { nameExpression: 'format', nameOptions: ['CSV'] })]),
      explored([seen('home.csv', 'CSV', { kind: 'menuitem' })]),
    );
    expect(coverage.uncertain.map((c) => c.reason)).toEqual(['seen with this name as a menuitem', 'written as a button at src/a.tsx:1']);
  });

  test('blames a limit when one stopped the exploration', () => {
    const { coverage } = report(config, scanned([code('Save')]), explored([], 'actions'));
    expect(coverage.unreached[0]!.reason).toBe('the exploration stopped at its actions limit');
  });

  test.each([
    ['no "source" is given in config.json', project('uiatlas'), scanned([])],
    ['1 source file(s) cannot be read', config, scanned([code('Save')], [{ file: 'src/a.vue', reason: 'this kind of file is not supported' }])],
  ])('gives no percentage when %s', (reason, settings, result) => {
    const output = report(settings, result, explored([seen('home.save', 'Save')]));
    expect(output.coverage).toMatchObject({ percentage: null, unavailable: reason });
    expect(output.summary).toContain('Coverage cannot be calculated');
    expect(output.summary).not.toContain('%');
  });
});
