import { describe, expect, test } from 'vitest';
import { parseNotes, parseScreen, report, type ExploredControl, type ExploreResult, type ScanControl, type ScanResult } from '../src/index.ts';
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
  roles: ['admin', 'viewer'],
  disabled: false,
  ...more,
});
const scanned = (controls: ScanControl[]): ScanResult => ({ version: '1', files: 1, unreadable: [], controls });
const explored = (controls: ExploredControl[], more: Partial<ExploreResult> = {}): ExploreResult => ({
  version: '1',
  baseUrl: 'http://localhost:1',
  screens: [{ id: 'home', path: '/', title: 'Home' }],
  controls,
  blocked: [],
  actions: 0,
  limit: { hit: null, queued: [] },
  failures: [],
  ...more,
});
const config = project('uiatlas', { source: ['../src'], roles: { admin: {}, viewer: {} } });
const notes = (value: object) => {
  const parsed = parseNotes(JSON.stringify({ version: '1', ...value }, null, 2), 'notes.json');
  if (!parsed.ok) throw new Error(parsed.problems[0]!.message);
  return parsed.value;
};

describe('notes', () => {
  test('rename a control everywhere, describe it and explain an unreached one', () => {
    const output = report(
      config,
      scanned([code(null, { line: 2 }), code('Menu', { line: 3 }), code('Export', { line: 4, conditions: ['paid'] })]),
      explored(
        [
          seen('home.unnamed-1', null, { locator: 'button' }),
          seen('home.menu', 'Menu', { reach: [{ goto: '/' }, { click: 'home.unnamed-1' }] }),
        ],
        { failures: ['goto /, click home.unnamed-1: timed out'] },
      ),
      notes({
        controls: { 'home.unnamed-1': { id: 'home.help', description: 'Opens the help panel' } },
        unreached: [{ file: 'src/a.tsx', kind: 'button', name: 'Export', reason: 'Only on the paid plan' }],
      }),
    );
    const [help, menu] = output.screens[0]!.controls;
    expect(help).toMatchObject({ id: 'home.help', description: 'Opens the help panel' });
    expect(menu!.reach).toEqual([{ goto: '/' }, { click: 'home.help' }]);
    expect(parseScreen(JSON.stringify(output.screens[0]), 'home.json').ok).toBe(true);
    expect(output.coverage.confirmed.flatMap((c) => c.ids)).toEqual(['home.help', 'home.menu']);
    expect(output.coverage.failures).toEqual(['goto /, click home.help: timed out']);
    expect(output.coverage.unreached).toMatchObject([{ reason: 'inside condition `paid`', note: 'Only on the paid plan' }]);
    expect(output.summary).toContain('button "Export" - Only on the paid plan');
    expect(output.coverage.problems).toEqual([]);
  });

  test('reports entries that match nothing and renames that collide, with their position', () => {
    const output = report(
      config,
      scanned([code('Save')]),
      explored([seen('home.save', 'Save'), seen('home.close', 'Close')]),
      notes({
        controls: { 'home.gone': { id: 'home.other' }, 'home.close': { id: 'home.save' } },
        unreached: [{ file: 'src/a.tsx', kind: 'button', name: null, nameExpression: 'title', reason: 'x' }],
      }),
    );
    expect(output.screens[0]!.controls.map((c) => c.id)).toEqual(['home.save', 'home.close']);
    expect(output.coverage.problems).toEqual([
      'notes.json:4:18 "home.gone" matches no control. Remove it or use an id from the screens.',
      'notes.json:8:13 "home.close" cannot be renamed to "home.save": another control has that id.',
      'notes.json:12:5 No unreached control is a button named {title} in src/a.tsx. Remove the entry or fix it.',
    ]);
    expect(output.summary).toContain('Problems:\n  notes.json:4:18');
  });

  test('are checked like the other files', () => {
    const parsed = parseNotes('{\n  "version": "1",\n  "unreached": [{ "file": "a", "kind": "button", "name": "B" }]\n}', 'notes.json');
    expect(parsed).toMatchObject({
      ok: false,
      problems: [{ line: 3, column: 17, message: 'Unreached entry 1 has no "reason" value. Add "reason" with a short sentence.' }],
    });
  });
});

describe('report counts and data-guide', () => {
  const output = report(
    config,
    scanned([
      code('Add', { line: 1, guide: 'users.add' }),
      code('Delete', { line: 2 }),
      code('Secret', { line: 3, conditions: ['flag'] }),
      code('Nowhere', { line: 1, file: 'src/b.tsx', reachable: false }),
    ]),
    explored(
      [
        seen('users.add', 'New user', { guide: true }),
        seen('home.delete', 'Delete', { roles: ['admin'] }),
      ],
      { warnings: ['two share data-guide'] },
    ),
  );

  test('matches by data-guide before the name, and marks it in the screen', () => {
    expect(output.coverage.confirmed.map((c) => [c.line, c.ids])).toEqual([[1, ['users.add']], [2, ['home.delete']]]);
    expect(output.screens[0]!.controls[0]).toMatchObject({ id: 'users.add', guide: true, origin: 'confirmed' });
    expect(output.summary).toContain('Warnings:\n  two share data-guide');
  });

  test('counts confirmed and unreached code controls per screen and per role', () => {
    expect(output.coverage.screens).toEqual({ home: { confirmed: 2, unreached: 1 } });
    expect(output.coverage.roles).toEqual({ admin: { confirmed: 2, unreached: 2 }, viewer: { confirmed: 1, unreached: 3 } });
    expect(output.summary).toContain('Per screen (confirmed/unreached): home 2/1, no screen 0/1');
    expect(output.summary).toContain('Per role (confirmed/unreached): admin 2/2, viewer 1/3');
  });

  test('does not rename a control whose id the app gives', () => {
    const renamed = report(config, scanned([]), explored([seen('users.add', 'Add', { guide: true })]), notes({ controls: { 'users.add': { id: 'users.plus' } } }));
    expect(renamed.screens[0]!.controls[0]!.id).toBe('users.add');
    expect(renamed.coverage.problems[0]).toContain('comes from data-guide');
  });
});
