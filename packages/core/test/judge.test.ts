import type { Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { Judging } from '../src/explore/judge.ts';
import { candidates } from '../src/explore/ladder.ts';
import { launchBrowser } from '../src/index.ts';
import type { Judge } from '../src/scan/judges.ts';
import { serve } from './serve.ts';

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
});
afterAll(() => browser.close());

const check = (body: string): Judge => ({ code: `return (__v) => { ${body} };`, kind: 'holds', reads: null, patterns: [] });

test('a check that never ends is dropped, and the others still say what they say', async () => {
  const judging = new Judging(browser);
  const checks = [check('while (__v) {} return true;'), check("return __v === 'b';")];
  expect(await judging.order(checks, ['code'], ['a', 'b'], {}, 'text')).toEqual(['b', 'a']);
  const before = Date.now();
  expect(await judging.order(checks, ['code'], ['c', 'b'], {}, 'text')).toEqual(['b', 'c']);
  expect(Date.now() - before).toBeLessThan(2000);
  await judging.close();
}, 30_000);

test('the checks found in a source reach neither the app nor the network', async () => {
  const server = await serve();
  const judging = new Judging(browser);
  const send = check(`return Promise.any([fetch('${server.origin}/a'), new Promise((done, fail) => { const socket = new WebSocket('${server.origin.replace('http', 'ws')}/b'); socket.onopen = done; socket.onerror = socket.onclose = fail; })]).then(() => __v === 'a', () => __v === 'b');`);
  expect(await judging.order([send], ['code'], ['a', 'b'], {}, 'text')).toEqual(['b', 'a']);
  expect(server.log).toEqual([]);
  await judging.close();
  await server.close();
}, 30_000);

test('a date that may not be before another is looked for after it', () => {
  const list = candidates({ space: 'date', said: ['The last day cannot be before the first day'], about: 'Last day', rules: [], loose: [], others: [{ value: '2027-03-01', space: 'date', type: 'date' }], around: [], type: 'date', digits: false });
  expect(list[0]! > '2027-03-01').toBe(true);
});

const given = (code: string, rest: Partial<Judge> = {}): Judge => ({ code: `return (__v, __values) => { ${code} };`, kind: 'holds', reads: null, patterns: [], ...rest });

test('a figure that follows from others of the form is tried: a sum of them and a share of one', async () => {
  const judging = new Judging(browser);
  const sum = given('return +__v === +__values.one + +__values.two + +__values.three;', { reads: ['total', 'one', 'two', 'three'] });
  expect((await judging.order([sum], ['total'], ['1', '2'], { one: '320', two: '45', three: '7' }, 'number'))[0]).toBe('372');
  const share = given('return Math.abs(+__v - +__values.budget * 0.04) < 0.005;', { numbers: [0.04, 0.005] });
  expect((await judging.order([share], ['fee'], ['1', '2'], { budget: '6725' }, 'number'))[0]).toBe('269');
  await judging.close();
});

test('a value the constant of a check lists is tried, and a choice is given nothing but its options', async () => {
  const judging = new Judging(browser);
  const listed = given("return __v === 'XQ-7';", { domains: { '': ['XQ-7'] }, patterns: [{ source: '^ZZ\\d$', flags: '' }] });
  expect((await judging.order([listed], ['code'], ['abc'], {}, 'text'))[0]).toBe('XQ-7');
  expect(await judging.order([listed], ['code'], ['One', 'Two'], {}, 'choice')).toEqual(['One', 'Two']);
  await judging.close();
});

test('a date is chosen that leaves some value of a field not yet given, and written as the field writes it', async () => {
  const judging = new Judging(browser);
  const age = given(
    "const born = __values.born.split('/'); const years = new Date().getFullYear() - +born[2]; return !(__values.grade && Math.abs(years - { First: 6, Second: 7 }[__values.grade]) > 1);",
    { reads: ['born', 'grade'], domains: { grade: ['First', 'Second'] } },
  );
  const [first] = await judging.order([age], ['born'], ['15/03/1990'], {}, 'text');
  const years = new Date().getFullYear() - Number(first!.split('/')[2]);
  expect(first).toMatch(/^\d\d\/\d\d\/\d{4}$/);
  expect(years).toBeGreaterThanOrEqual(5);
  expect(years).toBeLessThanOrEqual(8);
  await judging.close();
});

test('a check that reads text is given text for a number, and a pattern it builds is followed', async () => {
  const judging = new Judging(browser);
  const fee = given("return Math.abs(Number(__v.replace(',', '.')) - +__values.budget * 0.04) < 0.005;", { numbers: [0.04] });
  expect((await judging.order([fee], ['fee'], ['1', '2'], { budget: '6725' }, 'number'))[0]).toBe('269');
  const dated = given("return new RegExp('^HC-' + (2000 + 26) + '-\\\\d{4}$').test(__v);");
  expect((await judging.order([dated], ['cert'], ['abc'], {}, 'text'))[0]).toMatch(/^HC-2026-\d{4}$/);
  await judging.close();
});
