// Runs the checks of the source on values, so that what is tried in a form is what its own code
// takes: a check digit or a sum need not be guessed at. The code runs in a blank page of its own.
import type { Browser, Page } from 'playwright';
import type { Judge } from '../scan/judges.ts';
import { dayFrom } from './ladder.ts';
import { matching } from './pattern.ts';

export type Values = Record<string, unknown>;

// What the checks say of each value: whether it passes those about it alone, and then those that
// weigh it against other values, which may be the ones that are wrong. Null where none can tell.
function verdicts({ judges, keys, candidates, values }: { judges: Judge[]; keys: string[]; candidates: unknown[]; values: Values }) {
  const checks = judges.flatMap((judge) => {
    try {
      const run = new Function(judge.code)() as (value: unknown, values: Values, key: string) => unknown;
      // A field it also reads that nothing is held for, and that it says what may be: a value is good
      // where one of those would be.
      const other = judge.reads?.find((read) => !keys.includes(read) && !(read in values) && judge.domains?.[read]);
      return [{ kind: judge.kind, run, across: !!judge.reads?.some((read) => !keys.includes(read)), other, among: other === undefined ? [] : judge.domains![other]!.slice(0, 20) }];
    } catch {
      return [];
    }
  });
  // The expressions that a check builds as it runs say what it takes, as much as those written out.
  const page = globalThis as unknown as { RegExp: RegExpConstructor; built?: Set<string> };
  const Real = page.RegExp;
  const built = (page.built ??= new Set<string>());
  page.RegExp = function (source: string | RegExp, flags?: string) {
    if (typeof source === 'string' && built.size < 20) built.add(source);
    return new Real(source, flags);
  } as unknown as RegExpConstructor;
  return Promise.all(
    candidates.map(async (candidate) => {
      const all = { ...values };
      for (const key of keys) all[key] = candidate;
      // As the form itself is asked for one of its values.
      const get = (key?: string) => (key === undefined ? all : all[key]);
      Object.defineProperty(all, 'getFieldValue', { value: get });
      Object.defineProperty(all, 'getValues', { value: get });
      let good = false;
      let odd = false;
      for (const { kind, run, across, other, among } of checks) {
        let passes: boolean | undefined;
        for (const each of other === undefined ? [undefined] : among) {
          if (other !== undefined) all[other] = each;
          let result: unknown;
          try {
            try {
              result = await run(candidate, all, keys[0] ?? '');
            } catch (error) {
              // A check written for what was typed is not handed a number.
              if (typeof candidate !== 'number' || !(error instanceof TypeError)) throw error;
              for (const key of keys) all[key] = String(candidate);
              result = await run(String(candidate), all, keys[0] ?? '');
              for (const key of keys) all[key] = candidate;
            }
          } catch (error) {
            // A validator that rejects says so with an Error of its own; anything else is code that
            // could not run.
            if (kind !== 'rule' || (error as Error)?.constructor !== Error) continue;
            result = false;
          }
          if (result === '?') continue;
          passes = kind === 'holds' ? !!result : kind === 'fails' ? !result : result === true || result === null || result === undefined || result === '';
          if (passes) break;
        }
        if (other !== undefined) delete all[other];
        if (passes === undefined) continue;
        if (passes) good = true;
        else if (across) odd = true;
        else return -1;
      }
      return odd ? 0 : good ? 1 : null;
    }),
  ).finally(() => (page.RegExp = Real));
}

// A field of a step: the names it goes by, what it may be given (what it holds first) and the
// checks that are handed its value.
export interface Choice {
  keys: string[];
  values: string[];
  judges: Judge[];
  numeric: boolean;
}

// Looks for one value of each field that passes every check at once, changing the fields a failing
// check reads, one and then two at a time. Returns which value of each and whether all then pass, or
// null where nothing fails less.
function solving({ judges, fields, values }: { judges: Judge[]; fields: Choice[]; values: Values }) {
  const names = fields.map((field) => field.keys.map((key) => key.toLowerCase()));
  const made = (judge: Judge, own: number | null) => {
    try {
      const run = new Function(judge.code)() as (value: unknown, values: Values, key: string) => unknown;
      const reads = own === null ? judge.reads!.flatMap((read) => names.findIndex((keys) => keys.includes(read.toLowerCase()))).filter((at) => at >= 0) : [own];
      // A check that reads what is nowhere to be had is of something else.
      const had = own !== null || judge.reads!.every((read) => read in values || names.some((keys) => keys.includes(read.toLowerCase())));
      return had && reads.length ? [{ kind: judge.kind, run, reads, own }] : [];
    } catch {
      return [];
    }
  };
  const checks = [...judges.flatMap((judge) => made(judge, null)), ...fields.flatMap((field, at) => field.judges.flatMap((judge) => made(judge, at)))];
  const failing = async (chosen: number[]) => {
    const all = { ...values };
    const typed = fields.map((field, at) => {
      const value = field.values[chosen[at]!]!;
      return field.numeric && /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value;
    });
    fields.forEach((field, at) => field.keys.forEach((key) => (all[key] = typed[at])));
    const get = (key?: string) => (key === undefined ? all : all[key]);
    Object.defineProperty(all, 'getFieldValue', { value: get });
    Object.defineProperty(all, 'getValues', { value: get });
    const failed: number[][] = [];
    for (const { kind, run, reads, own } of checks) {
      const at = own ?? reads[0]!;
      let result: unknown;
      try {
        try {
          result = await run(typed[at], all, fields[at]!.keys[0] ?? '');
        } catch (error) {
          if (typeof typed[at] !== 'number' || !(error instanceof TypeError)) throw error;
          result = await run(String(typed[at]), { ...all, ...Object.fromEntries(fields[at]!.keys.map((key) => [key, String(typed[at])])) }, fields[at]!.keys[0] ?? '');
        }
      } catch (error) {
        if (kind !== 'rule' || (error as Error)?.constructor !== Error) continue;
        result = false;
      }
      if (result === '?') continue;
      const passes = kind === 'holds' ? !!result : kind === 'fails' ? !result : result === true || result === null || result === undefined || result === '';
      if (!passes) failed.push(reads);
    }
    return failed;
  };
  return (async () => {
    let chosen = fields.map(() => 0);
    let failed = await failing(chosen);
    const wrongAtFirst = failed.length;
    if (!failed.length) return null;
    for (let round = 0; round < 8 && failed.length; round++) {
      const wrong = [...new Set(failed.flat())];
      let best: { chosen: number[]; failed: number[][] } | undefined;
      const tried = async (next: number[]) => {
        const left = await failing(next);
        if (left.length < (best?.failed ?? failed).length) best = { chosen: next, failed: left };
      };
      const changed = (from: number[], at: number, to: number) => from.map((each, index) => (index === at ? to : each));
      for (const at of wrong) for (let to = 0; to < fields[at]!.values.length; to++) await tried(changed(chosen, at, to));
      // Two that only pass together, such as a start and an end.
      if (!best) {
        for (const one of wrong) {
          for (const two of wrong) {
            if (one >= two) continue;
            for (let a = 0; a < Math.min(fields[one]!.values.length, 40) && !best; a++) {
              for (let b = 0; b < Math.min(fields[two]!.values.length, 40); b++) await tried(changed(changed(chosen, one, a), two, b));
            }
          }
        }
      }
      if (!best) break;
      ({ chosen, failed } = best);
    }
    // Fewer failing is worth a press: some checks may be of another step.
    return failed.length < wrongAtFirst ? { chosen, all: !failed.length } : null;
  })();
}

const CHECKS = { digit: '0123456789', upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' };

// A date as digits, the ways a code may hold one, and a number as it is.
function digitsOf(value: unknown): string[] {
  const text = String(value);
  const date = /^(\d{4})-(\d\d)-(\d\d)/.exec(text);
  if (date) return [date[1]!.slice(2) + date[2] + date[3], date[1]! + date[2] + date[3], date[3]! + date[2] + date[1]!.slice(2)];
  const digits = text.replace(/\D/g, '');
  return digits.length >= 4 && digits.length >= text.length - 2 ? [digits] : [];
}

// Values close to these: with the other values of the form written into them, and then with each
// character that may be a check of the rest.
function near(seeds: string[], others: unknown[]): string[] {
  const spliced: string[] = [];
  const held = others.flatMap(digitsOf);
  for (const seed of seeds) {
    for (const run of seed.matchAll(/\d{4,}/g)) {
      for (const digits of held) {
        if (digits.length > run[0].length) continue;
        spliced.push(seed.slice(0, run.index) + digits.padStart(run[0].length, '0') + seed.slice(run.index + run[0].length));
      }
    }
  }
  const found: string[] = [...spliced];
  // What a short value starts with, such as a prefix a code must have, on each longer one.
  const starts = seeds.filter((seed) => seed.length <= 4);
  for (const seed of seeds.filter((seed) => /^\d{5,}$/.test(seed)).slice(0, 4)) for (const start of starts) spliced.push(start + seed.slice(start.length));
  found.push(...spliced);
  for (const seed of [...spliced, ...seeds]) {
    const last = seed.at(-1) ?? '';
    const set = /\d/.test(last) ? CHECKS.digit : /[a-z]/i.test(last) ? CHECKS.upper : '';
    for (const char of set) found.push(seed.slice(0, -1) + char);
    // Two check digits after the letters that start it, as in a bank account.
    const lead = /^[A-Z]{2}(\d\d)/.exec(seed);
    if (lead) for (let number = 0; number < 100; number++) found.push(seed.slice(0, 2) + String(number).padStart(2, '0') + seed.slice(4));
  }
  return found;
}

// Figures that follow from those of the form: sums of them, and each with those the checks are
// written with, such as a share of an amount or the least there may be.
function follow(others: unknown[], constants: number[]): string[] {
  const held = [...new Set(others.filter((value) => typeof value !== 'boolean' && /^\d+([.,]\d+)?$/.test(String(value))).map((value) => Number(String(value).replace(',', '.'))))].slice(0, 12);
  let sums = [0];
  for (const figure of held) sums = [...new Set([...sums, ...sums.map((sum) => sum + figure)])];
  const found = [...sums.slice(1)];
  for (const constant of constants) {
    found.push(constant);
    for (const figure of held) found.push(figure * constant, constant ? figure / constant : 0);
  }
  return [...new Set(found.filter((figure) => Number.isFinite(figure) && figure > 0).map((figure) => String(Math.round(figure * 100) / 100)))];
}

// The days as a text box writes them, where its values show that it holds one.
function written(shown: string[]): string[] {
  const separator = shown.map((value) => /^\d\d([/.-])\d\d\1\d{4}$/.exec(value)?.[1]).find(Boolean);
  return separator ? pool('date').map((day) => day.split('-').reverse().join(separator)) : [];
}

// More values of a kind than the ladder holds.
export function pool(space: string): string[] {
  if (space === 'date') {
    const days = [...Array(121).keys()].flatMap((at) => (at ? [dayFrom(at - 1), dayFrom(1 - at)] : [dayFrom(0)]));
    const far = [...Array(60).keys()].flatMap((at) => [dayFrom(120 + at * 14), dayFrom(-120 - at * 14)]);
    const years = [...Array(100).keys()].map((at) => dayFrom(-Math.round((at + 1) * 365.25) - 30));
    return [...days, ...far, ...years];
  }
  if (space === 'time') return [...Array(96).keys()].map((at) => `${String(Math.floor(at / 4)).padStart(2, '0')}:${String((at % 4) * 15).padStart(2, '0')}`);
  if (space === 'number') return [...[...Array(201).keys()].map(String), ...[250, 500, 1000, 2000, 5000, 10000, 50000, 100000, 500000, 1000000].map(String)];
  return [];
}

// Nothing the checks try to load or send leaves the page they run in.
const CLOSED = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-eval\'">';

// A check that takes this long on the values of one field is not going to end.
const PATIENCE = 3000;

// What became of the checks of a field, for whoever has to give its value.
export type Became = 'a value passes them' | 'found, no value tried passes them' | 'found, none could run';

export class Judging {
  private page: Promise<Page> | undefined;
  // Checks that did not end: they are not run again.
  private readonly endless = new Set<string>();
  private readonly browser: Browser;
  constructor(browser: Browser) {
    this.browser = browser;
  }

  private async open(): Promise<Page> {
    const context = await this.browser.newContext({ offline: true, serviceWorkers: 'block', acceptDownloads: false });
    await context.route('**/*', (route) => route.abort('blockedbyclient'));
    await context.routeWebSocket(/.*/, (socket) => void socket.close());
    const page = await context.newPage();
    context.on('page', (other) => void other.close().catch(() => {}));
    await page.setContent(CLOSED);
    return page;
  }

  // Null where the checks did not end. The page that still runs them is given up for a new one.
  private async run(judges: Judge[], keys: string[], candidates: unknown[], values: Values) {
    this.page ??= this.open();
    const page = await this.page;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), PATIENCE)));
    const said = await Promise.race([page.evaluate(verdicts, { judges, keys, candidates, values }).catch(() => [] as (number | null)[]), late]);
    clearTimeout(timer);
    if (said === null) {
      this.page = undefined;
      void page.context().close().catch(() => {});
    }
    return said;
  }

  private async ask(judges: Judge[], keys: string[], candidates: string[], values: Values, numeric: boolean): Promise<(number | null)[]> {
    const typed = candidates.map((value) => (numeric && /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value));
    const usable = judges.filter((judge) => !this.endless.has(judge.code));
    const said = await this.run(usable, keys, typed, values);
    if (said) return said;
    // Which of them it is shows when each is run by itself.
    for (const judge of usable) if (usable.length === 1 || !(await this.run([judge], keys, typed, values))) this.endless.add(judge.code);
    const left = usable.filter((judge) => !this.endless.has(judge.code));
    return left.length && left.length < usable.length ? ((await this.run(left, keys, typed, values)) ?? []) : [];
  }

  // Which value of each field passes all the checks of a step together, where those held do not.
  async solve(judges: Judge[], fields: Choice[], values: Values): Promise<{ chosen: number[]; all: boolean } | null> {
    this.page ??= this.open();
    const page = await this.page;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((done) => (timer = setTimeout(() => done(null), PATIENCE)));
    const usable = { judges: judges.filter((judge) => !this.endless.has(judge.code)), values, fields: fields.map((field) => ({ ...field, judges: field.judges.filter((judge) => !this.endless.has(judge.code)) })) };
    const found = await Promise.race([page.evaluate(solving, usable).catch(() => null), late.then(() => 'late' as const)]);
    clearTimeout(timer);
    if (found !== 'late') return found;
    this.page = undefined;
    void page.context().close().catch(() => {});
    return null;
  }

  // The values with those the checks take first, and those they refuse last. Where they take none of
  // them, others are made until some are taken.
  async order(judges: Judge[], keys: string[], values: string[], others: Values, space: string, keep?: (value: string) => boolean, tell?: (became: Became) => void): Promise<string[]> {
    const usable = judges.filter((judge) => !judge.reads || judge.reads.some((read) => keys.includes(read)));
    if (!usable.length || !keys.length || !values.length) return values;
    const numeric = space === 'number';
    const said = await this.ask(usable, keys, values, others, numeric);
    const became = (verdicts: (number | null)[]): Became =>
      verdicts.includes(1) ? 'a value passes them' : verdicts.every((verdict) => verdict === null || verdict === undefined) ? 'found, none could run' : 'found, no value tried passes them';
    tell?.(became(said));
    const rank = (verdict: number | null | undefined) => (verdict === 1 ? 2 : verdict === 0 ? 1 : verdict === -1 ? -1 : 0);
    let found = values.map((value, index) => ({ value, verdict: said[index] }));
    // All or nothing but refusals: what is taken may not be among them.
    // A choice has no values but its options.
    if (space !== 'choice' && !said.includes(1) && said.some((verdict) => verdict === 0 || verdict === -1)) {
      const built = await (await this.page)!.evaluate(() => [...((globalThis as { built?: Set<string> }).built ?? [])]).catch(() => [] as string[]);
      const patterned = [...usable.flatMap((judge) => judge.patterns), ...built.map((source) => ({ source, flags: '' }))].flatMap(({ source, flags }) => matching(source, flags));
      // What the constants of the checks say the value may be, and the words written in them, such
      // as the start a code must have.
      const listed = usable.flatMap((judge) => [...keys, ...(judge.reads ? [] : [''])].flatMap((key) => judge.domains?.[key] ?? []));
      const words = usable.flatMap((judge) => judge.words ?? []).filter((word) => word.length <= 12);
      const seeds = [...new Set([...patterned, ...values.filter((value) => /\d/.test(value)).slice(0, 20), ...values.slice(0, 6), ...words.slice(0, 40)])];
      const figures = follow(Object.values(others), usable.flatMap((judge) => judge.numbers ?? []));
      const made = [...new Set([...listed, ...patterned, ...figures, ...pool(space), ...(space === 'text' ? [...written([...values, ...patterned]), ...near(seeds, Object.values(others))] : [])])];
      const more = (keep ? made.filter(keep) : made).slice(0, 20000);
      const also = await this.ask(usable, keys, more, others, numeric);
      tell?.(became([...said, ...also]));
      // A few are enough, and no more than a form could be given.
      const taken = more.map((value, index) => ({ value, verdict: also[index] }));
      found = [...taken.filter((item) => item.verdict === 1).slice(0, 4), ...found];
      // None passes what weighs it against the rest, so those are what may have to change.
      if (!found.some((item) => item.verdict === 1 || item.verdict === 0)) found = [...taken.filter((item) => item.verdict === 0).slice(0, 4), ...found];
    }
    return [...new Set(found.sort((a, b) => rank(b.verdict) - rank(a.verdict)).map((item) => item.value))];
  }

  async close() {
    await (await this.page?.catch(() => undefined))?.context().close();
  }
}
