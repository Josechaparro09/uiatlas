import { describe, expect, test } from 'vitest';
import { checkMap } from '../../packages/core/src/index.ts';
import { answerKey, flows, screens } from './truth.ts';

describe('demo truth files', () => {
  test('parse and pass the map check', () => {
    expect(flows.map((flow) => flow.id)).toEqual(['users.create', 'users.deactivate']);
    expect(checkMap({ screens, flows })).toEqual([]);
  });

  // The screen files hold the reaching procedure of each control, so none may be left out.
  test('give a reaching procedure for exactly the reachable entries of the answer key', () => {
    const mapped = screens.flatMap((screen) =>
      screen.controls.map(({ id, kind, name, roles }) => ({ id, screen: screen.id, kind, name, roles })),
    );
    const reachable = answerKey
      .filter((entry) => entry.status === 'reachable')
      .map(({ id, screen, kind, name, roles }) => ({ id, screen, kind, name, roles }));
    const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
    expect(mapped.sort(byId)).toEqual(reachable.sort(byId));
  });

  test('have no repeated ids in the answer key', () => {
    expect(new Set(answerKey.map((entry) => entry.id)).size).toBe(answerKey.length);
  });
});
