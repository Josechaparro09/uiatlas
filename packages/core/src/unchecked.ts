// What a flow that passes shows and does not check: values of the result that whoever wrote it may
// have left out, and texts that hold without proving much. It is advice, read from screens that
// "validate" is on anyway.
import type { Page } from 'playwright';
import { listed } from './describe.ts';
import { pageLines, type Line, type PageRecord, type Seen } from './explore/in-page.ts';
import { look } from './explore/session.ts';
import { holding, normalise } from './kinds.ts';
import type { Expected } from './schema.ts';

export interface Unchecked {
  where: string;
  texts: string[];
  // Messages, which a "row" in the expected result leaves out.
  messages?: true;
  // What the row or card of the result said before the task as well.
  before?: true;
}

// An expected text that the page would show without what it is there to prove.
export interface Weak {
  where: string;
  text: string;
  // Where it is, when that is more than one place.
  spots?: string[];
  // How to write it, when it says nothing by itself.
  write?: string;
}

// What a page shows at one moment; "record" is the row or card asked for, when exactly one holds it,
// and "own" what that says.
export interface Reading {
  path: string;
  lines: Line[];
  messages: string[];
  controls: Seen[];
  record: PageRecord | undefined;
  own: Line[];
}

export async function read(page: Page, row: string | undefined): Promise<Reading> {
  const snapshot = await look(page, false, row === undefined ? undefined : normalise(row));
  const records = snapshot.records ?? [];
  const [record] = records.length === 1 ? records : [];
  return {
    path: snapshot.path,
    lines: await page.evaluate(pageLines),
    messages: snapshot.messages.map((message) => message.name),
    controls: snapshot.controls,
    record,
    own: record ? await page.evaluate(pageLines, true) : [],
  };
}

// How many texts are given for each place.
const MOST = 12;
export const short = (text: string, most = 80) => (text.length > most ? `${text.slice(0, most - 3)}...` : text);

export const checked = ({ text, still, gone }: Expected) => [text, still, gone].flatMap((each) => listed(each));

// The mark of a required field is no part of its name.
const named = (text: string) => normalise(text).replace(/^[*\u2217\u2731]\s*|\s*[*\u2217\u2731]$/g, '');

// The names of what is there to be used: they are no values. A link in a row often is one.
export const namesOf = (controls: Seen[]) =>
  new Set(
    controls
      .filter((control) => !control.message && !control.listens && !(control.kind === 'link' && control.row))
      .flatMap((control) => (control.name ? [named(control.name)] : [])),
  );

export const worded = (text: string) => /[\p{L}\p{N}]/u.test(text);
const lettered = (text: string) => /\p{L}/u.test(text);
export const bounded = (whole: string, part: string) => holding(part).some((source) => new RegExp(source, 'iu').test(normalise(whole)));
const same = (one: string, other: string) => normalise(one) === normalise(other);

// A value as it can be put in an expected result.
export const said = ({ heading, value }: Pick<Line, 'heading' | 'value'>) => (heading === undefined ? value : `${heading}: ${value}`);

// "Heading: value" taken apart, when the page has such a heading.
export function headingIn(text: string, lines: Line[]): { heading: string; value: string } | undefined {
  for (let at = text.indexOf(':'); at > 0; at = text.indexOf(':', at + 1)) {
    const heading = text.slice(0, at);
    if (lines.some((line) => line.heading !== undefined && same(line.heading, heading))) return { heading, value: text.slice(at + 1) };
  }
  return undefined;
}

// The lines under the heading that a text names, and whether one of them is all that it says.
export function underHeading(text: string, lines: Line[]): { lines: Line[]; holds: boolean } | undefined {
  const apart = headingIn(text, lines);
  if (!apart) return undefined;
  const under = lines.filter((line) => line.heading !== undefined && same(line.heading, apart.heading));
  return { lines: under, holds: under.some((line) => same(line.value, apart.value)) };
}

// Whether what a line says is told by an expected text. That of another check on the same screen has to
// say which value it is about: a figure alone may be any.
function covers(wanted: string, line: Line, lines: Line[], own: boolean): boolean {
  const either = (one: string, other: string) =>
    same(one, other) || (Math.min(one.length, other.length) > 2 && (one.length > other.length ? bounded(one, other) : bounded(other, one)));
  const { heading, value } = line;
  const apart = headingIn(wanted, lines);
  if (apart) return heading !== undefined && same(heading, apart.heading) && either(value, apart.value.trim());
  // A short figure is told by a text of its own row that has it as a word, such as "Cash 1".
  if (own && lettered(wanted) && normalise(wanted).split(' ').includes(normalise(value))) return true;
  if (heading === undefined) return either(value, wanted) && (own || lettered(wanted));
  if (either(`${heading} ${value}`, wanted) && !bounded(heading, wanted)) return own || lettered(value) || bounded(wanted, heading);
  return either(value, wanted) && (own || lettered(value));
}

export interface Told {
  // What the check expects, and what the others on the same screen do.
  expected: Expected;
  others: Expected[];
  // Whether a text is told by the control that is expected.
  tells?: (text: string) => boolean;
  // What was given before, so that nothing is given twice.
  given: Set<string>;
}

function advised(lines: Line[], all: Line[], { expected, others, given }: Told): string[] {
  const texts = lines.flatMap((line) => {
    // The row that is asked for is told by being there. Another check is as good as this one for the
    // row it is about.
    const about = ({ row }: Expected) => row !== undefined && line.heading !== undefined && bounded(row, line.heading);
    if ([expected, ...others].some((each) => [...checked(each), ...listed(each.row)].some((wanted) => covers(wanted, line, all, each === expected || about(each))))) return [];
    const text = said(line);
    if (given.has(normalise(text))) return [];
    given.add(normalise(text));
    return [short(text)];
  });
  return texts.length > MOST ? [...texts.slice(0, MOST), `and ${texts.length - MOST} more`] : texts;
}

const asLine = (text: string): Line => ({ text, value: text });

// The messages that were not there "before" and that nothing expected tells.
export const newMessages = (before: Reading, after: Reading, told: Told) =>
  advised(after.messages.filter((text) => worded(text) && !before.messages.includes(text) && !told.tells?.(text)).map(asLine), after.lines, told);

// What the page says that it did not "before". On another screen than that, also what it showed, such
// as a form that holds the values the record now has: only what the first page of the flow has as well
// is taken for a part of every page.
export function appeared(before: Reading, after: Reading, first: Reading, told: Told): string[] {
  const names = namesOf(after.controls);
  const common = new Set(first.lines.map((line) => normalise(said(line))));
  const known = (text: string) => before.path === after.path || common.has(text);
  const old = new Set(before.lines.map((line) => normalise(said(line))).filter(known));
  // What was one of several under a title and is alone there now, or the other way round, is not new.
  const values = (lines: Line[]) => new Set(lines.filter((line) => !plain(line.value)).map((line) => normalise(line.value)));
  const bare = values(before.lines.filter((line) => line.heading === undefined && known(normalise(line.value))));
  const headed = values(before.lines.filter((line) => line.heading !== undefined && known(normalise(said(line)))));
  const there = (line: Line) => old.has(normalise(said(line))) || (line.heading === undefined ? headed : bare).has(normalise(line.value));
  const inMessage = (text: string) => after.messages.some((message) => bounded(message, text));
  const fresh = after.lines.filter(
    (line) => worded(line.value) && !line.title && !there(line) && !(line.heading === undefined && names.has(named(line.value))) && !inMessage(line.value) && !told.tells?.(line.text),
  );
  return advised(fresh, after.lines, told);
}

// What the row or card says that nothing expected covers: what is new in it, or what it said before.
export function inRow(before: Reading | undefined, after: Reading, told: Told, as: 'new' | 'before'): string[] {
  const names = namesOf(after.controls);
  const then = new Set((before?.own ?? []).map((line) => normalise(said(line))));
  const values = after.own.filter(
    (line) =>
      worded(line.value) &&
      !line.title &&
      !same(line.value, told.expected.row!) &&
      !(line.heading === undefined && names.has(named(line.value))) &&
      then.has(normalise(said(line))) === (as === 'before'),
  );
  return advised(values, after.own, told);
}

// A figure, a date or one short word: any other could stand in its place. "Balance $ 5" says what it is.
const plain = (text: string) => {
  const words = (text.match(/\p{L}+/gu) ?? []).filter((word) => !/^(de|of|del)$/i.test(word));
  if (!/\s/.test(text.trim())) return /\d/.test(text) || text.length <= 12;
  return words.length < 2 && (!/^\p{L}/u.test(text) || /^\p{L}+\.? \d{1,2},? \d{4}$/u.test(text));
};

// The expected texts that hold and prove little: those that are in several places, and those that say
// nothing without their heading.
export function weakIn(after: Reading, { text, row }: Expected): Omit<Weak, 'where'>[] {
  const lines = row === undefined ? [...after.lines, ...after.messages.filter((message) => !after.lines.some((line) => bounded(message, line.text))).map(asLine)] : after.own;
  const headings = new Set(lines.flatMap((line) => (line.heading === undefined ? [] : [normalise(line.heading)])));
  return listed(text).flatMap((wanted): Omit<Weak, 'where'>[] => {
    const target = normalise(wanted);
    if (headingIn(wanted, lines)) return [];
    const spots = lines.filter(
      (line) => !(line.title && headings.has(normalise(line.value).replace(/\s*:$/, ''))) && [line.text, `${line.heading} ${line.value}`].some((each) => normalise(each).includes(target)),
    );
    const [one] = spots;
    if (!one) return [];
    const places = [...new Set(spots.map((line) => (line.heading === undefined ? line.text : said(line))))];
    // All of a line is as long as it gets.
    if (spots.some((line) => line.heading === undefined && same(line.text, wanted))) return [];
    if (places.length > 1) return [{ text: wanted, spots: places.map((each) => short(around(each, wanted))) }];
    const known = one.heading === undefined || normalise(one.heading).includes(target) || bounded(`${row ?? ''} ${wanted}`, one.heading);
    if (!known && plain(wanted)) return [{ text: wanted, write: said(one) }];
    return [];
  });
}

// The part of a long line that holds a text.
function around(line: string, text: string): string {
  const at = line.toLowerCase().indexOf(text.toLowerCase());
  if (line.length <= 60 || at < 0) return line;
  const from = at > 30 ? line.indexOf(' ', at - 30) + 1 : 0;
  const to = line.indexOf(' ', at + text.length + 20);
  return `${from ? '...' : ''}${line.slice(from, to < 0 ? undefined : to)}${to < 0 ? '' : '...'}`;
}

export const uncheckedLine = ({ where, texts, messages, before }: Unchecked) => {
  const list = texts.map((text, at) => (at === MOST ? text : `"${text}"`)).join(', ');
  if (before) return `  as before: ${list} (${where})`;
  if (!messages) return `  new and not checked, ${where}: ${list}`;
  return `  new and not checked, ${where}: message ${list} (a "row" leaves it out: expect the message here, and look at the row in "checks")`;
};

// One line for each text in several places, and one for all of a check that lack their heading.
export function weakLines(weak: Weak[]): string[] {
  return [...Map.groupBy(weak, (each) => each.where)].flatMap(([where, those]) => {
    const bare = those.filter((each) => each.write !== undefined);
    const quoted = (texts: string[]) => texts.map((text) => `"${text}"`).join(', ');
    return [
      ...those.flatMap(({ text, spots }) => (spots ? [`  weak, ${where}: "${text}" is there ${spots.length} times: ${quoted(spots.slice(0, 4))}${spots.length > 4 ? ', ...' : ''}. Write it with the words beside it`] : [])),
      ...(bare.length ? [`  weak, ${where}: ${quoted(bare.map((each) => each.text))} ${bare.length === 1 ? 'says nothing by itself' : 'say nothing by themselves'}. Write ${quoted(bare.map((each) => each.write!))}`] : []),
    ];
  });
}

export interface Value {
  headings: string[];
  value: string;
}
