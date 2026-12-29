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

describe('a run cut by a limit', () => {
  const { coverage, summary } = report(
    config,
    scanned([code('Export', { line: 2, conditions: ['FLAGS.export'] }), code('Gone', { line: 3 }), code('When', { line: 4, kind: 'textbox' })]),
    { ...explored([seen('home.when', 'When', { kind: 'date' })], 'seconds'), limit: { hit: 'seconds', queued: ['a', 'b'] } },
  );

  test('says so first, and how to raise it', () => {
    expect(summary.split('\n').slice(0, 2)).toEqual([
      'INCOMPLETE: the exploration stopped at its seconds limit with 2 actions left, so controls may be missing and roles may be incomplete.',
      'Raise "limits.seconds" (now 1800) in config.json, then run explore and report again.',
    ]);
    expect(coverage.rolesIncomplete).toBe(true);
  });

  test('gives both reasons for an unreached control', () => {
    expect(coverage.unreached.map((c) => c.reason)).toEqual([
      'inside condition `FLAGS.export`; the exploration stopped at its seconds limit',
      'the exploration stopped at its seconds limit',
    ]);
  });

  test('confirms a text field seen as a date field when the name is the only one on both sides', () => {
    expect(coverage.confirmed.map((c) => [c.line, c.ids])).toEqual([[4, ['home.when']]]);
  });
});

describe('which place in the code a control comes from', () => {
  const field = (name: string, file: string, more: Partial<ScanControl> = {}) => code(name, { file, ...more });
  const sources = (result: ReturnType<typeof report>) =>
    Object.fromEntries(result.screens.flatMap((screen) => screen.controls.map((c) => [c.id, c.source?.file])));

  test('is the one beside the controls that are certain, or none', () => {
    const scanned_ = {
      ...scanned([
        field('Email', 'src/NewCustomer.tsx'),
        field('Email', 'src/Login.tsx'),
        field('Password', 'src/Login.tsx'),
        field('Cancel', 'src/Edit.tsx'),
        field('Cancel', 'src/FormActions.tsx'),
        field('Save customer', 'src/NewCustomer.tsx'),
        field('Help', 'src/Edit.tsx'),
        field('Help', 'src/Login.tsx'),
      ]),
      imports: { 'src/NewCustomer.tsx': ['src/FormActions.tsx'] },
    };
    const result = report(
      config,
      scanned_,
      explored([
        seen('home.email', 'Email'),
        seen('home.password', 'Password'),
        seen('home.new-customer.email', 'Email', { layer: 'New customer' }),
        seen('home.new-customer.cancel', 'Cancel', { layer: 'New customer' }),
        seen('home.new-customer.save-customer', 'Save customer', { layer: 'New customer' }),
        seen('home.other.help', 'Help', { layer: 'Other' }),
      ]),
    );
    expect(sources(result)).toEqual({
      'home.email': 'src/Login.tsx',
      'home.password': 'src/Login.tsx',
      'home.new-customer.email': 'src/NewCustomer.tsx',
      'home.new-customer.cancel': 'src/FormActions.tsx',
      'home.new-customer.save-customer': 'src/NewCustomer.tsx',
      'home.other.help': undefined,
    });
  });

  test('gives a link named after data to the place that computes its name', () => {
    const { coverage } = report(
      config,
      scanned([
        code(null, { kind: 'link', line: 22 }),
        code(null, { kind: 'link', line: 125, nameExpression: 'order.id', repeated: true }),
      ]),
      explored([seen('home.unnamed-1', null, { kind: 'link', samples: ['A-1', 'A-2'] })]),
    );
    expect(coverage.confirmed.map((c) => c.line)).toEqual([125]);
    expect(coverage.unreached.map((c) => c.line)).toEqual([22]);
  });
});

describe('several controls seen for one repeated place in the code', () => {
  test('are one entry of the map', () => {
    const { screens, coverage } = report(
      config,
      scanned([code(null, { nameExpression: '`Remove ${name}`', namePattern: '^remove .+$', repeated: true })]),
      explored([seen('home.remove', 'Remove Ada', { roles: ['admin'] }), seen('home.remove-2', 'Remove Bo', { roles: ['viewer'] })]),
    );
    expect(screens[0]!.controls).toMatchObject([{ id: 'home.remove', name: null, roles: ['admin', 'viewer'], origin: 'confirmed' }]);
    expect(coverage.totals.browser).toEqual({ total: 1, confirmed: 1, observed: 0, uncertain: 0 });
    expect(coverage.confirmed[0]!.ids).toEqual(['home.remove']);
  });
});

test('a control that a cut run saw for only some roles says so in its screen file', () => {
  const roles = project('uiatlas', { source: ['../src'], roles: { user: {}, admin: {} } });
  const marks = (hit: 'seconds' | null, seenBy: string[]) =>
    report(roles, scanned([]), explored([seen('home.save', 'Save', { roles: seenBy })], hit)).screens[0]!.controls[0]!.rolesIncomplete;
  expect(marks('seconds', ['user'])).toBe(true);
  expect(marks('seconds', ['user', 'admin'])).toBeUndefined();
  expect(marks(null, ['user'])).toBeUndefined();
});

test('names every item of an unreached list', () => {
  const { summary } = report(config, scanned([code('', { name: null, nameExpression: 'period', nameOptions: ['Week', 'Month'] })]), explored([]));
  expect(summary).toContain('button {period} ("Week", "Month")');
});

test('does not blame a form for what is not of its file', () => {
  const scanned = scanned2();
  const explored2 = { ...explored([]), rejected: [{ screen: '/login', button: 'Sign in', error: 'Wrong password' }] };
  expect(report(config, scanned, explored2).coverage.unreached.map((c) => c.reason).join()).not.toContain('did not accept');
});
const scanned2 = () => scanned([code('Save rental')]);
