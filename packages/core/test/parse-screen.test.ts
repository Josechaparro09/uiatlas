import { describe, expect, test } from 'vitest';
import { parseScreen } from '../src/index.ts';

const FILE = 'screens/users.json';

describe('parseScreen', () => {
  test('returns the screen when the file is valid', () => {
    const screen = {
      version: '1',
      id: 'users',
      path: '/users',
      title: 'Users',
      controls: [
        { id: 'users.new', kind: 'button', name: 'New user', roles: ['admin'], origin: 'observed' },
        {
          id: 'users.help',
          kind: 'other',
          name: null,
          roles: ['admin', 'viewer'],
          origin: 'inferred',
          reach: [{ click: 'users.new' }],
          source: { file: 'src/Users.tsx', line: 12 },
        },
      ],
    };
    expect(parseScreen(JSON.stringify(screen), FILE)).toEqual({ ok: true, value: screen });
  });

  test('describes faults in controls and in their reach steps', () => {
    const text = [
      '{"version":"1","id":"users","path":"/users","title":"Users","controls":[',
      '{"id":"users.new","kind":"tab","roles":[],"origin":"observed"},',
      '{"id":"users.csv","kind":"menuitem","name":"CSV","roles":["admin"],"origin":"observed","reach":[{"select":"users.export"}]}',
      ']}',
    ].join('\n');
    const result = parseScreen(text, FILE);
    expect(result).toEqual({
      ok: false,
      problems: [
        { file: FILE, path: 'controls[0].name', line: 2, column: 1, message: 'Control 1 has no "name" value. Add "name" with the visible label, or null when the control has none.' },
        { file: FILE, path: 'controls[0].kind', line: 2, column: 26, message: 'Control 1 has a wrong "kind" value. Use "button", "link", "textbox", "checkbox", "combobox", "menuitem", "date" or "other".' },
        { file: FILE, path: 'controls[0].roles', line: 2, column: 40, message: 'Control 1 has a wrong "roles" value. Use a list with at least one role name.' },
        { file: FILE, path: 'controls[1].reach[0].option', line: 3, column: 97, message: 'Control 2, reach step 1 chooses from a list but has no "option" value. Add "option" with the choice to select.' },
      ],
    });
  });
});
