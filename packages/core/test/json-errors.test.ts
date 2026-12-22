import { describe, expect, test } from 'vitest';
import { parseFlow } from '../src/index.ts';

const FILE = 'flows/broken.json';

function problemsOf(text: string) {
  const result = parseFlow(text, FILE);
  if (result.ok) throw new Error('expected problems');
  return result.problems;
}

describe('JSON syntax errors', () => {
  test('reports a missing comma with its line and column', () => {
    expect(problemsOf('{\n  "version": "1"\n  "id": "a"\n}')).toEqual([
      { file: FILE, path: '', line: 3, column: 3, message: 'The file is not valid JSON: expected "," or "}". Fix the text at this position.' },
    ]);
  });

  test('counts CRLF as one line break', () => {
    expect(problemsOf('{\r\n  "version": "1",\r\n  "id": tru\r\n}')).toMatchObject([{ line: 3, column: 9 }]);
  });

  test('reports an unfinished string, a bad escape, trailing text and an empty file', () => {
    expect(problemsOf('{"id": "a')).toMatchObject([{ line: 1, column: 8 }]);
    expect(problemsOf('{"id": "a\\q"}')).toMatchObject([{ line: 1, column: 10 }]);
    expect(problemsOf('{} x')).toMatchObject([{ line: 1, column: 4 }]);
    expect(problemsOf('')).toMatchObject([{ line: 1, column: 1 }]);
  });
});

test('reports "__proto__" as an unknown key instead of ignoring it', () => {
  const text =
    '{"version":"1","id":"a","goal":"A","role":"admin","status":"draft","start":"/","steps":[{"click":"a"}],"expect":{"visible":"a"},"__proto__":{}}';
  const result = parseFlow(text, 'flows/a.json');
  expect(result.ok ? [] : result.problems.map((problem) => problem.path)).toEqual(['__proto__']);
});
