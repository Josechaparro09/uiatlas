import { describe, expect, test } from 'vitest';
import { parseFlow } from '../src/index.ts';

const FILE = 'flows/users.create.json';

function problemsOf(lines: string[]) {
  const result = parseFlow(lines.join('\n'), FILE);
  if (result.ok) throw new Error('expected problems');
  return result.problems;
}

const HEADER = '{"version":"1","id":"users.create","goal":"Create a user","role":"admin","status":"draft","start":"/users",';
const FOOTER = '"expect":{"visible":"users.created-message"}}';

describe('flow problems', () => {
  test('points at the step that is missing "example"', () => {
    expect(problemsOf([HEADER, '"steps":[{"click":"users.new"},', '  {"fill":"users.form.email"}],', FOOTER])).toEqual([
      { file: FILE, path: 'steps[1].example', line: 3, column: 3, message: 'Step 2 fills a field but has no "example" value. Add "example" with the text to type.' },
    ]);
  });

  test('reports every problem, ordered by position', () => {
    const problems = problemsOf([
      '{"version":"2","id":"Users Create","goal":"Create a user","role":"admin","status":"done","start":"users",',
      '"steps":[{"select":"users.form.role"},{"click":"users.new","fill":"users.form.email"},"open",',
      '{"goto":"/users","effect":"write"}],',
      '"extra":1}',
    ]);
    expect(problems.map(({ line, column, path }) => `${line}:${column} ${path}`)).toEqual([
      '1:1 expect',
      '1:12 version',
      '1:21 id',
      '1:83 status',
      '1:98 start',
      '2:10 steps[0].option',
      '2:39 steps[1]',
      '2:87 steps[2]',
      '3:18 steps[3].effect',
      '4:1 extra',
    ]);
    expect(problems.map((problem) => problem.message)).toContain(
      'Step 2 must have exactly one of "goto", "click", "fill", "select" or "waitFor". Keep one action per step.',
    );
    expect(problems.at(-1)!.message).toBe('The flow has an unknown key "extra". Remove it or check the spelling.');
  });

  test('reports a key written twice at the second one', () => {
    expect(problemsOf([HEADER, '"steps":[{"click":"users.new","click":"users.new"}],', FOOTER])).toEqual([
      { file: FILE, path: 'steps[0].click', line: 2, column: 31, message: 'The key "click" appears twice in the same object. Remove one of them.' },
    ]);
  });

  test('understands escapes and unicode, and counts them as written', () => {
    const lines = [HEADER.replace('Create a user', 'A\\u00f1adir \\"one\\" \\n'), '"steps":[{"click":"users.new"}],', FOOTER];
    const result = parseFlow(lines.join('\r\n'), FILE);
    expect(result).toMatchObject({ ok: true, value: { goal: 'Añadir "one" \n' } });
    expect(problemsOf(['{"goal":"\\u00f1 ñ","x":1}']).find((p) => p.path === 'x')).toMatchObject({ line: 1, column: 20 });
  });
});
