import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { launchBrowser, parseScreen, walk, type Control, type WalkResult } from '../src/index.ts';
import { project } from './project.ts';
import { serve } from './serve.ts';

const browser = await launchBrowser();
const server = await serve('walk-app');
const folders: string[] = [];
afterAll(async () => {
  await browser.close();
  await server.close();
  await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
});

const control = (id: string, kind: Control['kind'], name: string | null, more: Partial<Control> = {}): Control => ({
  id,
  kind,
  name,
  roles: ['admin'],
  origin: 'inferred',
  reach: [{ goto: '/' }],
  ...more,
});

// A map folder with one screen, and the same app for two roles.
async function mapped(controls: Control[]) {
  const dir = await mkdtemp(join(tmpdir(), 'uiatlas-walk-'));
  folders.push(dir);
  await mkdir(join(dir, 'screens'));
  const file = join(dir, 'screens', 'home.json');
  await writeFile(file, `${JSON.stringify({ version: '1', id: 'home', path: '/', title: 'Customers', controls }, null, 2)}\n`);
  const settings = { baseUrl: server.origin, roles: { admin: { query: { role: 'admin' } }, viewer: { query: { role: 'viewer' } } } };
  const run = (options = {}) => walk(project(dir, settings), { browser, patience: 600, ...options });
  const read = async () => {
    const parsed = parseScreen(await readFile(file, 'utf8'), file);
    if (!parsed.ok) throw new Error(parsed.problems[0]!.message);
    return Object.fromEntries(parsed.value.controls.map((each) => [each.id, each]));
  };
  return { dir, run, read };
}

const status = (result: WalkResult, id: string) => Object.values(result.controls[id]!.roles).map((each) => each.status);

const opening = [{ goto: '/' }, { click: 'home.new' }];
const right = [
  control('home.new', 'button', 'New customer', { roles: ['admin', 'viewer'] }),
  control('home.help', 'button', 'Help', { roles: ['admin', 'viewer'] }),
  control('home.remind', 'button', 'Send reminder', { roles: ['admin', 'viewer'] }),
  control('home.delete-all', 'button', 'Delete all'),
  control('home.actions', 'button', null, { roles: ['admin', 'viewer'], pattern: 'Actions for {customer}' }),
  control('home.icon', 'button', null, { roles: ['admin', 'viewer'] }),
  control('home.new.name', 'textbox', 'Full name', { reach: opening }),
  // The way may end with the step that uses the control.
  control('home.new.save', 'button', 'Save', { reach: [...opening, { click: 'home.new.save' }] }),
];

describe('walking a map written from the source', () => {
  test('confirms what is as the map says, and writes that into the screen files', async () => {
    const map = await mapped(right);
    const result = await map.run();
    expect(Object.fromEntries(right.map(({ id }) => [id, status(result, id)]))).toEqual(Object.fromEntries(right.map(({ id, roles }) => [id, roles.map(() => 'confirmed')])));
    expect(result.ok).toBe(true);
    expect(result.notInMap).toEqual([]);
    const written = await map.read();
    expect(written['home.new']!.origin).toBe('confirmed');
    // What has no name to be found by is given where it was found.
    expect(written['home.actions']).toMatchObject({ origin: 'confirmed', name: null, pattern: 'Actions for {customer}', locator: expect.any(String) });
    expect(written['home.icon']!.locator).toEqual(expect.any(String));
    expect(written['home.help']!.locator).toBeUndefined();
  }, 60_000);

  test('never confirms a wrong name, kind, role, way or pattern, and says what was there', async () => {
    const map = await mapped([
      control('home.new', 'button', 'New customer'),
      control('home.name', 'button', 'New costumer'),
      control('home.kind', 'link', 'New customer'),
      control('home.role', 'button', 'Delete all', { roles: ['viewer'] }),
      control('home.way', 'textbox', 'Full name'),
      control('home.pattern', 'button', null, { pattern: 'Orders of {customer}' }),
      control('home.broken', 'button', 'Save', { reach: [{ goto: '/' }, { click: 'home.name' }] }),
    ]);
    const result = await map.run();
    for (const id of ['home.name', 'home.kind', 'home.role', 'home.way', 'home.pattern']) expect(status(result, id), id).toEqual(['not shown']);
    expect(result.controls['home.name']!.roles.admin!.closest).toBe('button "New customer"');
    expect(result.controls['home.kind']!.roles.admin!.message).toBe('it is on screen as a button, not a link');
    expect(result.controls['home.broken']!.roles.admin).toMatchObject({ status: 'way failed', step: 2, onScreen: expect.arrayContaining(['button "New customer"']) });
    expect(result.ok).toBe(false);
    expect(result.text).toContain('Way fails at step 2');
    const written = await map.read();
    expect(written['home.new']!.origin).toBe('confirmed');
    expect(written['home.name']!.origin).toBe('inferred');
    // What the map lacks, once, with the way to it.
    expect(result.notInMap).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'button', name: 'Help', screen: 'home', way: ['goto /'] })]));
    expect(result.notInMap.filter((item) => item.name?.startsWith('Actions for'))).toHaveLength(1);
  }, 60_000);

  test('confirms the button of a message that is soon gone, but only in the state that showed it', async () => {
    const reminded = [{ goto: '/' }, { click: 'home.remind' }];
    const map = await mapped([
      control('home.remind', 'button', 'Send reminder'),
      control('home.new', 'button', 'New customer'),
      control('home.dismiss', 'button', 'Dismiss', { reach: reminded }),
      control('home.undo', 'button', 'Undo', { reach: reminded }),
      control('home.later', 'button', 'Dismiss', { reach: [...reminded, { click: 'home.new' }] }),
    ]);
    const result = await map.run();
    expect(status(result, 'home.dismiss')).toEqual(['confirmed']);
    expect(status(result, 'home.undo')).toEqual(['not shown']);
    expect(status(result, 'home.later')).toEqual(['not shown']);
  }, 60_000);

  test('waits for a save that has to wait for the other pages', async () => {
    // What another way loads for longer than a page is given to become quiet.
    const saving = await serve('saving-app', (request, response) => {
      if (request.url !== '/late') return false;
      setTimeout(() => response.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Late</h1><button type="button">Export</button>'), 6000);
      return true;
    });
    try {
      const map = await mapped([
        control('home.save', 'button', 'Save'),
        control('home.undo', 'button', 'Undo', { reach: [{ goto: '/' }, { click: 'home.save' }] }),
        control('home.export', 'button', 'Export', { reach: [{ goto: '/late' }] }),
      ]);
      const result = await walk(project(map.dir, { baseUrl: saving.origin, writes: 'allow', roles: { admin: {} } }), { browser, patience: 600 });
      expect(status(result, 'home.export')).toEqual(['confirmed']);
      expect(status(result, 'home.undo')).toEqual(['confirmed']);
    } finally {
      await saving.close();
    }
  }, 60_000);

  test('walks again only what is not confirmed or has changed', async () => {
    const map = await mapped([control('home.new', 'button', 'New customer'), control('home.help', 'button', 'Helpp')]);
    expect((await map.run()).walked).toBe(2);
    expect(await map.run()).toMatchObject({ walked: 1, kept: 1 });
    expect(await map.run({ all: true })).toMatchObject({ walked: 2, kept: 0 });
    const file = join(map.dir, 'screens', 'home.json');
    await writeFile(file, (await readFile(file, 'utf8')).replace('New customer', 'New client'));
    const changed = await map.run();
    expect(changed).toMatchObject({ walked: 2, kept: 0 });
    expect(status(changed, 'home.new')).toEqual(['not shown']);
  }, 90_000);

  test('keeps what it confirmed when the screen files are written again without the marks', async () => {
    const controls = [
      control('home.new', 'button', 'New customer'),
      control('home.actions', 'button', null, { pattern: 'Actions for {customer}' }),
      control('home.help', 'button', 'Helpp'),
    ];
    const map = await mapped(controls);
    const first = await map.run();
    expect(first).toMatchObject({ walked: 3, kept: 0 });
    const { locator } = (await map.read())['home.actions']!;
    // As a script that makes the files does: every mark is gone, and one name is corrected.
    const file = join(map.dir, 'screens', 'home.json');
    const again = controls.map((each) => (each.id === 'home.help' ? { ...each, name: 'Help' } : each));
    await writeFile(file, JSON.stringify({ version: '1', id: 'home', path: '/', title: 'Customers', controls: again }, null, 2));
    expect(await map.run()).toMatchObject({ walked: 1, kept: 2, ok: true });
    const written = await map.read();
    expect(Object.values(written).map((each) => each.origin)).toEqual(['confirmed', 'confirmed', 'confirmed']);
    expect(written['home.actions']!.locator).toBe(locator);
  }, 60_000);

  test('goes on through a kind taken for another, and still tells that control as wrong', async () => {
    const map = await mapped([control('home.new', 'link', 'New customer'), control('home.new.name', 'textbox', 'Full name *', { reach: opening })]);
    const result = await map.run();
    expect(status(result, 'home.new')).toEqual(['not shown']);
    expect(status(result, 'home.new.name')).toEqual(['confirmed']);
  }, 60_000);

  test('says which role sees a control that does not list it', async () => {
    const map = await mapped([control('home.new', 'button', 'New customer', { roles: ['admin', 'viewer'] }), control('home.help', 'button', 'Help')]);
    const result = await map.run();
    expect(result.notInMap).toContainEqual(expect.objectContaining({ id: 'home.help', roles: ['viewer'] }));
    expect(result.text).toContain(`Shown to a role that the control does not list (1):
- home.help to viewer — goto /
A control has one way. Add the role to its "roles" if that way works for it too; if not, list the control once more under another id, with that role and the way given here.`);
  }, 60_000);

  test('tells a control of several screens once for a role that it does not list', async () => {
    const both = ['admin', 'viewer'];
    const map = await mapped([control('home.new', 'button', 'New customer', { roles: both }), control('home.help', 'button', 'Help', { alsoOn: ['orders', 'bills'] })]);
    for (const id of ['orders', 'bills']) {
      const controls = [control(`${id}.new`, 'button', 'New customer', { roles: both, reach: [{ goto: `/${id}` }] })];
      await writeFile(join(map.dir, 'screens', `${id}.json`), JSON.stringify({ version: '1', id, path: `/${id}`, title: 'Customers', controls }));
    }
    const { text } = await map.run();
    expect(text.match(/home\.help to viewer/g)).toHaveLength(1);
  }, 60_000);

  test('says how to write a control whose way fits only some of its roles', async () => {
    const both = ['admin', 'viewer'];
    const map = await mapped([
      control('home.delete-all', 'button', 'Delete all'),
      control('home.new', 'button', 'New customer', { roles: both }),
      control('home.new.name', 'textbox', 'Full name', { roles: both, reach: [{ goto: '/' }, { click: 'home.new' }] }),
      control('home.help', 'button', 'Help', { roles: both, reach: [{ goto: '/' }, { click: 'home.delete-all' }] }),
      control('home.role', 'button', 'Delete all', { roles: both }),
    ]);
    const { text } = await map.run();
    const advice = (role: string) => `   confirmed for ${role}: this way fits only some of the roles. Take the others out of "roles" or, where they have a way of their own, list the control once more under another id, with those roles and that way.`;
    expect(text.split('\n').filter((line) => line.startsWith('   confirmed for'))).toEqual([advice('admin'), advice('admin')]);
  }, 60_000);

  test('takes what an earlier run confirmed for known when only the rest is walked', async () => {
    const map = await mapped([
      control('home.new', 'button', 'New customer'),
      control('home.actions', 'button', null, { pattern: '{customer}' }),
      control('home.icon', 'button', null),
      control('home.help', 'button', 'Helpp'),
    ]);
    const first = await map.run();
    expect(first.notInMap.map((item) => item.name)).not.toContain('Actions for Ada Fernsby');
    const again = await map.run();
    expect(again).toMatchObject({ walked: 1, kept: 3 });
    expect(again.notInMap.map((item) => item.name)).toEqual(first.notInMap.map((item) => item.name));
    // What was missing then and is in the map now is not missing.
    const file = join(map.dir, 'screens', 'home.json');
    await writeFile(file, (await readFile(file, 'utf8')).replace('Helpp', 'Help'));
    const fixed = await map.run();
    expect(fixed).toMatchObject({ walked: 1, kept: 3, ok: true });
    expect(first.notInMap.map((item) => item.name)).toContain('Help');
    expect(fixed.notInMap.map((item) => item.name)).toEqual(first.notInMap.map((item) => item.name).filter((name) => name !== 'Help'));
  }, 60_000);

  test('reports a faulty file with its line and walks nothing', async () => {
    const map = await mapped([control('home.new', 'button', 'New customer')]);
    const file = join(map.dir, 'screens', 'home.json');
    await writeFile(file, (await readFile(file, 'utf8')).replace('"button"', '"knob"'));
    const result = await map.run();
    expect(result).toMatchObject({ ok: false, walked: 0 });
    expect(result.text).toMatch(/home\.json:\d+:\d+ /);
  });
});

describe('what the source has and the map does not', () => {
  test('leaves out what notes.json explains, and says why the rest may not be missing', async () => {
    const map = await mapped([control('home.new', 'button', 'New customer')]);
    await mkdir(join(map.dir, 'src'));
    const source = `export function App({ items, label, open }) {
  return (
    <main>
      <button>New customer</button>
      <button>Retired</button>
      {open && <button>Later</button>}
      {open && <button>Explained</button>}
      {open && <button aria-label={label}>+</button>}
      {items && <form><button>New customer</button></form>}
    </main>
  );
}
`;
    await writeFile(join(map.dir, 'src', 'main.tsx'), source);
    const explained = (name: string) => ({ file: `${basename(map.dir)}/src/main.tsx`, kind: 'button', name, reason: 'shown on purpose' });
    await writeFile(join(map.dir, 'notes.json'), JSON.stringify({ version: '1', unreached: [explained('Retired'), explained('Explained')] }));
    const settings = { baseUrl: server.origin, roles: { admin: { query: { role: 'admin' } } }, source: ['src'] };
    const result = await walk(project(map.dir, settings), { browser, patience: 600 });
    expect([...result.source.certain, ...result.source.possible].join('\n')).not.toMatch(/Retired|Explained/);
    expect(result.text).toContain(
      'In the source and not in the map, to be checked: 3, of which 1 has no fixed name and 1 shares a name with a control of the map; this alone does not mean that they are missing (see walk.json).',
    );
  }, 60_000);

  test('says which source files it cannot compare', async () => {
    const map = await mapped([control('home.new', 'button', 'New customer')]);
    await mkdir(join(map.dir, 'src'));
    for (const name of ['Order.vue', 'Bill.vue']) await writeFile(join(map.dir, 'src', name), '<template><button>Export</button></template>');
    const settings = { baseUrl: server.origin, roles: { admin: { query: { role: 'admin' } } }, source: ['src'] };
    const result = await walk(project(map.dir, settings), { browser, patience: 600 });
    expect(result.source.unread).toEqual(['Bill.vue', 'Order.vue'].map((name) => `${basename(map.dir)}/src/${name}`));
    expect(result.text).toContain('Not compared with the map: 2 source files that uiatlas cannot read');
  }, 60_000);

  test('refuses a faulty notes.json before walking anything', async () => {
    const map = await mapped([control('home.new', 'button', 'New customer')]);
    await writeFile(join(map.dir, 'notes.json'), JSON.stringify({ version: '1', unreached: [{ file: 'src/main.tsx' }] }));
    await expect(map.run()).rejects.toThrow(/notes\.json/);
    expect((await map.read())['home.new']!.origin).toBe('inferred');
  }, 60_000);
});
