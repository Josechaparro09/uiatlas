// Wizards whose fields check what they are given; see forms/rules.ts. "forms/measure.ts" walks
// hundreds of them; a few are walked here.
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { launchBrowser } from '../src/index.ts';
import { judged, wizard } from './forms/rules-wizard.ts';
import { RULES } from './forms/rules.ts';
import { walk } from './forms/walk.ts';

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
});
afterAll(() => browser.close());

test('the bank has a value that passes each of its rules', () => {
  expect(RULES.length).toBeGreaterThanOrEqual(120);
  expect(new Set(RULES.map((rule) => rule.key)).size).toBe(RULES.length);
  const failing = RULES.filter((rule) => {
    const sample = typeof rule.sample === 'function' ? rule.sample() : rule.sample;
    const values: Record<string, unknown> = { [rule.key]: rule.kind === 'checkbox' ? true : sample };
    // What the rule depends on: its sample, or for a date the one that goes with it.
    if (rule.with) {
      const near = () => new Date(Date.parse(sample) - 86_400_000).toISOString().slice(0, 10);
      values[rule.with.key] = rule.with.sample || near();
    }
    return !judged(rule.check)(values[rule.key], values);
  }).map((rule) => rule.key);
  expect(failing).toEqual([]);
});

describe('wizards with rules', () => {
  test.concurrent.each([1, 2, 3, 4])('seed %i is completed with its source', async (seed) => {
    expect(await walk(browser, seed, true)).toMatchObject({ done: true });
  }, 120_000);
});
