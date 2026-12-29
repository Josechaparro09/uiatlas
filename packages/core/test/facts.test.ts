import { expect, test } from 'vitest';
import { learn, meeting, meets } from '../src/explore/facts.ts';

test('a multiple, a least total and a start are learned from what is said, and values made to meet them', () => {
  let facts = learn({}, ['Must be a multiple of 48'], '75');
  facts = learn(facts, ['The minimum order is 150. This comes to 21.60 now.'], '48');
  expect(facts).toEqual({ multiple: 48, least: 334 });
  expect(meeting(facts, ['75', '48'])[0]).toBe('336');
  const code = learn({}, ['Los códigos empiezan por 002.'], '123456');
  expect(meeting(code, ['123456'])).toEqual(['002456']);
  expect(meets(code, '123456')).toBe(false);
});
