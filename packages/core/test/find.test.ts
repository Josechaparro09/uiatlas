import { describe, expect, test } from 'vitest';
import { find, formatFind } from '../src/index.ts';
import { fixtureDir } from './serve.ts';

const dir = fixtureDir('map-files');
const ids = async (query: string, role?: string) => {
  const found = await find(dir, query, role ? { role } : {});
  return { flows: found.flows.map((f) => f.id), controls: found.controls.map((c) => c.id) };
};

describe('find', () => {
  test('gives a flow with readable steps', async () => {
    const found = await find(dir, 'How do I create a user?');
    expect(found.flows).toEqual([
      {
        id: 'users.create',
        goal: 'Create a user',
        role: 'admin',
        status: 'draft',
        changesData: true,
        start: '/users',
        steps: [
          '1. Click "New user" (button)',
          '2. Type "Ana" in "Name" (textbox)',
          '3. Choose "Admin" in "Role" (combobox)',
          '4. Click "Save" (button) - changes data',
        ],
        expect: '"User created" appears',
      },
    ]);
    expect(found.controls.find((c) => c.id === 'users.new')).toEqual({
      id: 'users.new',
      kind: 'button',
      name: 'New user',
      screen: 'users',
      roles: ['admin'],
      reach: 'go to /users',
    });
    expect((await find(dir, 'name')).controls[0]).toMatchObject({ id: 'users.name', reach: 'go to /users > click "New user"' });
    expect(formatFind(found)).toContain('users.create [draft, changes data] Create a user (role admin, start /users)');
  });

  test('tolerates case, accents and plurals in both languages', async () => {
    expect((await ids('CREATING USERS')).flows).toEqual(['users.create']);
    expect((await ids('cómo buscar usuarios')).flows).toEqual(['users.find']);
    expect((await ids('facturaciones')).controls).toEqual(['users.unnamed-1']);
  });

  test('keeps only what a role can use', async () => {
    expect(await ids('create user', 'viewer')).toEqual({ flows: [], controls: ['users.search'] });
  });

  test('says when nothing matches', async () => {
    const found = await find(dir, 'the order of a pizza');
    expect(found).toMatchObject({ flows: [], controls: [] });
    expect(formatFind(found)).toBe('nothing matches "the order of a pizza"');
  });
});

describe('find with several words', () => {
  test('gives the best partial matches, ranked, and also reads what screens show', async () => {
    const partial = await find(dir, 'create invoice total status');
    expect(partial.flows.map((f) => f.id)).toContain('users.create');
    expect(partial.partial).toBe(true);
    expect(formatFind(partial)).toContain('Only partial matches');
    // The expected text of a flow.
    expect((await ids('created')).flows).toContain('users.create');
  });
});
