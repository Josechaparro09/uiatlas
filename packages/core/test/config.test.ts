import { describe, expect, test } from 'vitest';
import { parseConfig } from '../src/config.ts';

const FILE = 'uiatlas/config.json';

describe('parseConfig', () => {
  test('fills in the defaults', () => {
    const text = '{"version":"1","baseUrl":"http://localhost:1","allow":["http://localhost:1"]}';
    expect(parseConfig(text, FILE)).toEqual({
      ok: true,
      value: {
        version: '1',
        baseUrl: 'http://localhost:1',
        allow: ['http://localhost:1'],
        source: [],
        routes: ['/'],
        roles: { user: {} },
        writes: 'block',
        components: {},
        engine: 'replay',
        values: {},
        limits: { actions: 800, depth: 6, seconds: 1800, forceTries: 0, forceSeconds: 60 },
      },
    });
  });

  test('says where each fault is', () => {
    const text = [
      '{"version":"1",',
      '"baseUrl":"localhost","allow":[],',
      '"writes":"yes",',
      '"limits":{"depth":0},',
      '"extra":1}',
    ].join('\n');
    expect(parseConfig(text, FILE)).toMatchObject({
      ok: false,
      problems: [
        { line: 2, path: 'baseUrl', message: 'The config has a wrong "baseUrl" value. Use the address of the running app, such as "http://localhost:3000".' },
        { line: 3, path: 'writes', message: 'The config has a wrong "writes" value. Use "block" or "allow".' },
        { line: 4, path: 'limits.depth' },
        { line: 5, path: 'extra', message: 'The config has an unknown key "extra". Remove it or check the spelling.' },
      ],
    });
  });
});

test('values of one screen are given under its path, and nothing else may hold values of their own', () => {
  const of = (values: unknown) => parseConfig(JSON.stringify({ version: '1', baseUrl: 'http://localhost:1', allow: [], values }, null, 2), 'config.json');
  expect(of({ Name: 'a', '/people/:id': { Name: 'b' } }).ok).toBe(true);
  const wrong = of({ People: { Name: 'b' } });
  expect(wrong.ok ? '' : wrong.problems.map((problem) => problem.message).join()).toContain('a path that starts with "/"');
  expect(of({ '/people': { Name: 1 } }).ok).toBe(false);
});
