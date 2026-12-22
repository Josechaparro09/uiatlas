import { describe, expect, test } from 'vitest';
import { parseFlow } from '../src/index.ts';

const FILE = 'flows/users.create.json';

describe('parseFlow', () => {
  test('returns the flow when the file is valid', () => {
    const text = `{"version":"1","id":"users.create","goal":"Create a user","role":"admin","status":"draft","start":"/users","steps":[{"click":"users.new"},{"fill":"users.form.email","example":"ana@example.com"},{"click":"users.form.save","effect":"write"}],"expect":{"visible":"users.created-message"}}`;
    expect(parseFlow(text, FILE)).toEqual({
      ok: true,
      value: {
        version: '1',
        id: 'users.create',
        goal: 'Create a user',
        role: 'admin',
        status: 'draft',
        start: '/users',
        steps: [
          { click: 'users.new' },
          { fill: 'users.form.email', example: 'ana@example.com' },
          { click: 'users.form.save', effect: 'write' },
        ],
        expect: { visible: 'users.created-message' },
      },
    });
  });
});
