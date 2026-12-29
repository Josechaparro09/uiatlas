import { describe, expect, test } from 'vitest';
import { matching } from '../src/explore/pattern.ts';

describe('values made from a regular expression', () => {
  test.each([
    /^\d{6,11}$/,
    /^[A-Z]{3}\d{3}$/,
    /^\+\d{2}\s?\d{10}$/,
    /^\(\d{3}\) \d{3}-\d{4}$/,
    /^(Calle|Carrera|Avenida) .*\d/,
    /^[^@ ]+@empresa\.com$/,
    /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,}$/,
    /^[a-z]+(-[a-z]+)+$/,
    /^(\d{1,3}\.){3}\d{1,3}$/,
    /^([01]\d|2[0-3]):(00|30)$/,
    /^\S+@\S+\.\S+$/,
    /^[A-HJ-NPR-Z0-9]{17}$/,
    /^#[0-9A-Fa-f]{6}$/,
  ])('%s', (pattern) => {
    const values = matching(pattern.source, pattern.flags);
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) expect(value).toMatch(pattern);
  });

  test('none for one that cannot be read', () => {
    expect(matching('(')).toEqual([]);
  });
});
