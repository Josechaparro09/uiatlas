import { describe, expect, test } from 'vitest';
import { checkMap, parseFlow, parseScreen, type Flow, type Screen } from '../src/index.ts';

function screen(file: string, controls: string[]): Screen {
  const text = ['{"version":"1","id":"users","path":"/users","title":"Users","controls":[', controls.join(',\n'), ']}'].join('\n');
  const result = parseScreen(text, file);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.value;
}

function flow(file: string, steps: string[], visible = 'users.message', role = 'viewer'): Flow {
  const text = [
    `{"version":"1","id":"users.create","goal":"Create","role":"${role}","status":"draft","start":"/users","steps":[`,
    steps.join(',\n'),
    `],\n"expect":{"visible":"${visible}"}}`,
  ].join('\n');
  const result = parseFlow(text, file);
  if (!result.ok) throw new Error(JSON.stringify(result.problems));
  return result.value;
}

const control = (id: string, roles: string) => `{"id":"${id}","kind":"button","name":"X","roles":${roles},"origin":"observed"}`;
const NEW = control('users.new', '["admin"]');
const MESSAGE = control('users.message', '["admin","viewer"]');

describe('checkMap', () => {
  test('accepts a map whose references all exist for the role', () => {
    const screens = [screen('screens/users.json', [NEW, MESSAGE])];
    const flows = [flow('flows/users.create.json', ['{"goto":"/users"}', '{"click":"users.new"}'], 'users.message', 'admin')];
    expect(checkMap({ screens, flows })).toEqual([]);
  });

  test('reports unknown controls in steps and in the expected result', () => {
    const screens = [screen('screens/users.json', [MESSAGE])];
    const flows = [flow('flows/users.create.json', ['{"click":"users.message"}', '{"waitFor":"users.gone"}'], 'users.other')];
    expect(checkMap({ screens, flows })).toEqual([
      { file: 'flows/users.create.json', path: 'steps[1].waitFor', line: 3, column: 12, message: 'Step 2 uses the control "users.gone", which no screen lists. Add it to a screen or fix the id.' },
      { file: 'flows/users.create.json', path: 'expect.visible', line: 5, column: 21, message: 'The expected result uses the control "users.other", which no screen lists. Add it to a screen or fix the id.' },
    ]);
  });

  test('reports a control the role of the flow may not use', () => {
    const screens = [screen('screens/users.json', [NEW, MESSAGE])];
    const flows = [flow('flows/users.create.json', ['{"click":"users.new"}'])];
    expect(checkMap({ screens, flows })).toEqual([
      { file: 'flows/users.create.json', path: 'steps[0].click', line: 2, column: 10, message: 'Step 1 uses the control "users.new", but the role "viewer" is not allowed to use it. Change the role of the flow or of the control.' },
    ]);
  });

  test('reports ids used twice, at the second use', () => {
    const screens = [screen('screens/a.json', [MESSAGE]), screen('screens/b.json', [MESSAGE])];
    const flows = [flow('flows/a.json', ['{"click":"users.message"}']), flow('flows/b.json', ['{"click":"users.message"}'])];
    expect(checkMap({ screens, flows })).toEqual([
      { file: 'screens/b.json', path: 'controls[0].id', line: 2, column: 7, message: 'The control id "users.message" is already used in screens/a.json. Give each control its own id.' },
      { file: 'flows/b.json', path: 'id', line: 1, column: 21, message: 'The flow id "users.create" is already used in flows/a.json. Give each flow its own id.' },
    ]);
  });

  test('names the usual file when the map was built by hand', () => {
    const flows: Flow[] = [{ version: '1', id: 'a', goal: 'g', role: 'admin', status: 'draft', start: '/', steps: [{ click: 'x' }], expect: { visible: 'x' } }];
    expect(checkMap({ screens: [], flows })[0]).toMatchObject({ file: 'flows/a.json', line: 1, column: 1 });
  });
});

describe('checkMap on the steps that reach a control', () => {
  const reached = (roles: string, step: string) =>
    `{"id":"users.form.save","kind":"button","name":"Save","roles":${roles},"origin":"observed","reach":[${step}]}`;

  test('reports a step that uses a control no screen lists', () => {
    const screens = [screen('screens/users.json', [NEW, reached('["admin"]', '{"click":"users.nwe"}')])];
    expect(checkMap({ screens, flows: [] })).toEqual([
      expect.objectContaining({
        file: 'screens/users.json',
        path: 'controls[1].reach[0].click',
        line: 3,
        message: 'Step 1 to reach "users.form.save" uses the control "users.nwe", which no screen lists. Add it to a screen or fix the id.',
      }),
    ]);
  });

  test('reports a step that a role of the control is not allowed to use', () => {
    const screens = [screen('screens/users.json', [NEW, reached('["admin","viewer"]', '{"click":"users.new"}')])];
    expect(checkMap({ screens, flows: [] }).map((problem) => problem.message)).toEqual([
      'Step 1 to reach "users.form.save" uses the control "users.new", but the role "viewer" is not allowed to use it. Change the roles of one of the two controls.',
    ]);
  });
});
