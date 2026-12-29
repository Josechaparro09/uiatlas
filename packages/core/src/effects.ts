// What a flow changes on the screens of its role, told by looking at all of them before and after it:
// what whoever wrote it may not have thought of. It is advice, as what a screen shows unchecked is.
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser, Page } from 'playwright';
import type { Project } from './config.ts';
import { listed as textsOf } from './describe.ts';
import { screenPath, routeOf } from './explore/identity.ts';
import { pageText, type PageRecord, type Seen } from './explore/in-page.ts';
import { matchesPath } from './explore/paths.ts';
import { BlockedLog } from './explore/safety.ts';
import { act, arrived, look, openPage, reset, type Snapshot } from './explore/session.ts';
import { holding, normalise } from './kinds.ts';
import type { Expected, Flow, Screen, Step } from './schema.ts';
import { checked, namesOf, short, worded, type Value } from './unchecked.ts';

export interface Change {
  // The address, with its tab unless the page opens with it, or "every screen" for what they all repeat.
  where: string;
  as: 'changed' | 'new' | 'gone';
  // The row or card it is in, or that is new or gone. For a new page, the one that links to it.
  row?: string;
  // The part of the page the row is in, given when it left one for another.
  near?: string;
  page?: true;
  texts: { text: string; was?: string }[];
}

export interface Effects {
  changed: Change[];
  // How much was looked at, or why nothing was.
  looked: string;
}

// How many pages are read side by side.
const PAGES = 8;
// How much is looked at, and how much of it is told.
const PLACES = 60;
const TABS = 12;
const MOST_PLACES = 12;
const MOST_TEXTS = 8;

interface Link {
  path: string;
  // What it says, and what the row or card it is in does.
  says: string[];
  row: string | undefined;
}

interface Row {
  // The list it is in: what is above it and what its columns are called.
  list: string;
  near: string;
  // The value that names it, and those after it that it takes to tell it from the other rows.
  label: string;
  name: string;
  values: Value[];
  text: string;
}

// What one place shows: an address, or a tab of it.
interface View {
  address: string;
  tab?: string;
  path: string;
  title: string;
  rows: Row[];
  lines: string[];
  names: Set<string>;
  links: Link[];
  // Whether its lists seem to be cut into pages.
  paged: boolean;
  at: number;
}

const pathOf = (address: string) => routeOf(new URL(address, 'http://app'));
const shape = (text: string) => normalise(text).replace(/\d[\d.,:/]*/g, '#');
const lettered = (text: string) => /\p{L}/u.test(text);
const keyOf = (view: View) => `${view.address}|${view.tab === undefined ? '' : shape(view.tab)}`;
const placeOf = (view: View) => (view.tab === undefined ? view.address : `${view.address}, tab "${view.tab}"`);
const bounded = (whole: string, part: string) => holding(part).some((source) => new RegExp(source, 'iu').test(normalise(whole)));

const PAGER = /^(next( page)?|(p[aá]gina )?siguientes?\b.*|page \d+|p[aá]gina \d+)$/i;
const OF_ALL = /\d+\s*(-|–|a|to)\s*\d+\s+(of|de)\s+\d+/i;

function linksOf(controls: Seen[], origin: string): Link[] {
  return controls.flatMap(({ kind, href, name, row }) => {
    if (kind !== 'link' || !href || new URL(href).origin !== origin) return [];
    return [{ path: routeOf(href), says: [name ?? '', row?.text ?? ''], row: (row?.tags.find((tag) => !tag.button && lettered(tag.text)) ?? row?.tags[0])?.text }];
  });
}

// All that a row or card says, part by part: its cells under their headings, and what is in none.
function valuesIn({ text, tags, cells = [] }: PageRecord): Value[] {
  const parts: string[] = [];
  let rest = text;
  const add = (part: string) => {
    const bare = part.replace(/^[^\p{L}\p{N}$€£+(-]+|[\s·|,;:–—-]+$/gu, '');
    if (worded(bare)) parts.push(bare);
  };
  // The label of a field is no value, unless that is all there is.
  const labels = tags.some((tag) => !tag.button && !tag.label && lettered(tag.text));
  for (const tag of tags) {
    const at = rest.indexOf(tag.text);
    if (at >= 0) {
      add(rest.slice(0, at));
      rest = rest.slice(at + tag.text.length);
    }
    if (!tag.button && !(tag.label && labels)) add(tag.text);
  }
  add(rest);
  const inCells = (part: string) => cells.some(({ headings, value }) => [value, ...headings].some((each) => normalise(each).includes(normalise(part))));
  return [...parts.filter((part) => !inCells(part)).map((value) => ({ headings: [], value })), ...cells.filter((cell) => worded(cell.value))];
}

function rowsOf({ records = [], controls }: Snapshot): Row[] {
  const rows = records.flatMap((record) => {
    // What can be done with a row is no value of it.
    const uses = controls.flatMap((control) => (control.row?.id === record.id && control.kind !== 'link' && control.name ? [normalise(control.name)] : []));
    const idle = (value: string) => !worded(uses.reduce((rest, name) => rest.replaceAll(name, ''), normalise(value))) || uses.some((name) => name.startsWith(`${normalise(value)} `));
    const values = valuesIn(record).filter((each) => !idle(each.value));
    if (!values.length) return [];
    const near = record.near[0] ?? '';
    // A time or a figure that comes first names nothing.
    const name = values.find((each) => lettered(each.value))?.value ?? record.tags.find((tag) => !tag.button && lettered(tag.text))?.text ?? values[0]!.value;
    return [{ list: [...record.near, ...values.map((each) => each.headings[0] ?? '')].map(shape).join('|'), near, label: '', name, values, text: record.text }];
  });
  const from = (row: Row) => row.values.findIndex((each) => each.value === row.name);
  const labels = (row: Row, many: number) => row.values.slice(from(row), from(row) + many).map((each) => each.value).join(' ');
  for (const row of rows) {
    if (from(row) < 0) {
      row.label = short(row.name);
      continue;
    }
    let many = 1;
    while (from(row) + many < row.values.length && rows.some((other) => other !== row && labels(other, many) === labels(row, many))) many++;
    row.label = short(labels(row, many));
  }
  return rows;
}

// A page may be still for a moment before it asks for what it lists. Read then, all of that would seem
// new the next time, so what it says must be the same twice.
const STEADY = 150;
async function steady(page: Page, settle: () => Promise<boolean>) {
  let last: string | undefined;
  for (let tries = 0; tries < 20; tries++) {
    const now = (await page.evaluate(pageText)).join('\n');
    if (now === last) return;
    last = now;
    await sleep(STEADY);
    await settle();
  }
}

async function viewOf({ page, settle }: Pick<Awaited<ReturnType<typeof openPage>>, 'page' | 'settle'>, address: string, tab?: string): Promise<{ view: View; seen: Snapshot }> {
  await steady(page, settle);
  const seen = await look(page, false, '');
  const lines = await page.evaluate(pageText, true);
  const view: View = {
    address,
    ...(tab === undefined ? {} : { tab }),
    path: seen.path,
    title: seen.title,
    rows: rowsOf(seen),
    lines,
    names: namesOf(seen.controls),
    links: linksOf(seen.controls, new URL(page.url()).origin),
    paged: seen.controls.some((control) => PAGER.test(control.name ?? '')) || OF_ALL.test(lines.join(' ')),
    at: Date.now(),
  };
  return { view, seen };
}

// How a value is said, so that it can be put in a check as it is.
function saying({ values, text }: Row, index: number): string {
  const { headings, value } = values[index]!;
  if (headings[0]) return `${headings[0]}: ${value}`;
  const before = values[index - 1]?.value;
  const both = `${before} ${value}`;
  return !lettered(value) && before && lettered(before) && !/\d/.test(before) && bounded(text, both) ? both : value;
}

// Whether two texts differ only by the time that went by between the looks at them.
function onlyTime(was: string, now: string, elapsed: number): boolean {
  const AGO = /\b(\d+|an?|una?)\s*(s|secs?|seconds?|segundos?|m|mins?|minutes?|minutos?)\b/gi;
  const CLOCK = /\b(\d{1,2}):(\d\d)(?::(\d\d))?\b/g;
  const seconds = (text: string) => [...text.matchAll(CLOCK)].map(([, h, m, s]) => Number(h) * 3600 + Number(m) * 60 + Number(s ?? 0));
  const rest = (text: string) => normalise(text).replace(CLOCK, '#').replace(AGO, '#').replace(/just now|ahora mismo|justo ahora/g, '#');
  if (rest(was) !== rest(now)) return false;
  const [one, other] = [seconds(was), seconds(now)];
  return one.every((each, index) => Math.abs(each - other[index]!) <= elapsed / 1000 + 60);
}

interface Difference {
  as: Change['as'];
  row?: Row;
  texts: { text: string; value: Value; was?: string }[];
}

const valueKey = ({ headings, value }: Value) => `${normalise(headings[0] ?? '')}|${normalise(value)}`;

// Takes out of both lists what is in each, wherever it is.
function leftOver<T>(before: T[], after: T[], key: (item: T) => string): [T[], T[]] {
  const counts = new Map<string, number>();
  for (const item of before) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  const fresh = after.filter((item) => {
    const left = counts.get(key(item)) ?? 0;
    if (left) counts.set(key(item), left - 1);
    return !left;
  });
  const lost = before.filter((item) => {
    const left = counts.get(key(item)) ?? 0;
    if (left) counts.set(key(item), left - 1);
    return left > 0;
  });
  return [lost, fresh];
}

// How much two rows seem to be one record: nothing when they are two.
function likeness(before: View, after: View, one: Row, other: Row): number {
  if (one.list !== other.list) return 0;
  const [first, second] = [one.name, other.name];
  const most = Math.max(one.values.length, other.values.length);
  const [lost] = leftOver(one.values, other.values, valueKey);
  const same = one.values.length - lost.length;
  const alone = (view: View, row: Row, by: (text: string) => string) =>
    view.rows.filter((each) => each.list === row.list && by(each.name) === by(row.name)).length === 1;
  if (normalise(first) === normalise(second)) return (alone(before, one, normalise) && alone(after, other, normalise)) || same * 2 >= most ? same + 1 : 0;
  // A line of its own with a number in it, and not one of many that a number tells apart.
  if (most === 1) return shape(first) === shape(second) && alone(before, one, shape) && alone(after, other, shape) ? 1 : 0;
  // Codes and dates tell records apart, and are not what is edited.
  return !(/\d/.test(first) && /\d/.test(second)) && same * 3 > most * 2 ? same : 0;
}

function differences(before: View, after: View): Difference[] {
  const elapsed = Math.abs(after.at - before.at);
  const numbered = (lines: string[]) => lines.map((line, index) => ({ line, index }));
  const found: Difference[] = [];
  const rowKey = (row: Row) => `${row.list}|${row.values.map(valueKey).join('|')}`;
  let [gone, fresh] = leftOver(before.rows, after.rows, rowKey);
  // A card that is left alone, or no longer is, may be read as the part of the page it is in, or as
  // text beside the rows.
  for (const row of gone) {
    const other = fresh.find((each) => {
      const [less, more] = leftOver(row.values, each.values, valueKey);
      const titles = (values: Value[], { near }: Row) => values.every(({ value }) => normalise(value) === normalise(near));
      return titles(less, each) && titles(more, row) && (bounded(row.text, each.text) || bounded(each.text, row.text));
    });
    if (!other) continue;
    gone = gone.filter((each) => each !== row);
    fresh = fresh.filter((each) => each !== other);
  }
  let [lost, now] = leftOver(numbered(before.lines), numbered(after.lines), (each) => normalise(each.line));
  const asText = (row: Row, lines: typeof now) => row.values.every(({ value }) => lines.some(({ line }) => bounded(line, value)));
  const without = (lines: typeof now, rows: Row[]) => lines.filter(({ line }) => !rows.some((row) => bounded(row.text, line) || row.values.some(({ value }) => bounded(line, value))));
  const [unlisted, listed] = [gone.filter((row) => asText(row, now)), fresh.filter((row) => asText(row, lost))];
  [gone, fresh] = [gone.filter((row) => !unlisted.includes(row)), fresh.filter((row) => !listed.includes(row))];
  [now, lost] = [without(now, unlisted), without(lost, listed)];
  const pairs = gone.flatMap((one) => fresh.map((other) => ({ one, other, score: likeness(before, after, one, other) }))).filter((pair) => pair.score);
  const changed: [Row, Row][] = [];
  for (const { one, other } of pairs.sort((a, b) => b.score - a.score)) {
    if (!gone.includes(one) || !fresh.includes(other)) continue;
    gone = gone.filter((row) => row !== one);
    fresh = fresh.filter((row) => row !== other);
    changed.push([one, other]);
  }
  for (const [one, other] of changed) {
    const [lost, now] = leftOver(one.values, other.values, valueKey);
    const texts = now.flatMap((value) => {
      const heading = normalise(value.headings[0] ?? '');
      const at = lost.findIndex((each) => (heading ? normalise(each.headings[0] ?? '') === heading : shape(each.value) === shape(value.value) || one.values.indexOf(each) === other.values.indexOf(value)));
      const [was] = at < 0 ? [] : lost.splice(at, 1);
      if (was && onlyTime(was.value, value.value, elapsed)) return [];
      return [{ text: saying(other, other.values.indexOf(value)), value, ...(was ? { was: was.value } : {}) }];
    });
    // A label made of what changed would not have been found before.
    const label = texts.some(({ value }) => value.value !== other.name && bounded(other.label, value.value)) ? short(other.name) : other.label;
    if (texts.length) found.push({ as: 'changed', row: { ...other, label }, texts });
  }
  // A list cut into pages lets go of its last rows for new ones, and fills up when it loses one.
  for (const list of new Set([...gone, ...fresh].map((row) => row.list))) {
    const [then, now] = [before, after].map((view) => view.rows.filter((row) => row.list === list)) as [Row[], Row[]];
    if (then.length !== now.length || !(before.paged || after.paged || then.length % 5 === 0)) continue;
    const ends = (rows: Row[], among: Row[]) => rows.slice(rows.findLastIndex((row) => !among.includes(row)) + 1);
    const [pushed, pulled] = [ends(then, gone), ends(now, fresh)];
    const inside = (rows: Row[], end: Row[]) => rows.filter((row) => row.list === list && !end.includes(row)).length;
    const [entered, left] = [inside(fresh, pulled), inside(gone, pushed)];
    const out = new Set([...(entered ? pushed.slice(-entered) : []), ...(left ? pulled.slice(-left) : [])]);
    gone = gone.filter((row) => !out.has(row));
    fresh = fresh.filter((row) => !out.has(row));
  }
  // "No payments yet" makes room for the first one, and comes back after the last one.
  const empty = (row: Row, own: Row[], others: Row[]) =>
    row.values.length === 1 && !/\d/.test(row.name) && own.filter((each) => each.list === row.list).length === 1 && others.some((each) => each.near === row.near && each.values.length > 1);
  [gone, fresh] = [gone.filter((row) => !empty(row, before.rows, fresh)), fresh.filter((row) => !empty(row, after.rows, gone))];
  for (const row of gone) found.push({ as: 'gone', row, texts: [] });
  for (const row of fresh) {
    const texts = row.values.map((value, index) => ({ text: saying(row, index), value })).filter(({ value }) => !bounded(row.label, value.value));
    found.push({ as: 'new', row, texts });
  }
  // A table that is new brings the names of its columns.
  const columns = new Set(after.rows.flatMap((row) => row.values.flatMap((each) => each.headings.map(normalise))));
  for (const { line, index } of now) {
    if (!worded(line) || columns.has(normalise(line))) continue;
    const at = lost.findIndex((each) => shape(each.line) === shape(line));
    const [was] = at < 0 ? [] : lost.splice(at, 1);
    if (was ? onlyTime(was.line, line, elapsed) : after.names.has(normalise(line))) continue;
    const above = after.lines[index - 1];
    const text = !lettered(line) && above && lettered(above) && above.length <= 40 ? `${above} ${line}` : line;
    found.push({ as: 'changed', texts: [{ text, value: { headings: [], value: line }, ...(was ? { was: was.line } : {}) }] });
  }
  return found;
}

// Where the flow itself looks, and what it expects there.
interface Looked {
  path: string;
  expected: Expected;
  // What it was already said to show and not check.
  shown: string[];
}

function covered(looked: Looked[], row: Row | undefined, { text, value }: { text: string; value: Value }): boolean {
  const same = (one: string, other: string) => normalise(one) === normalise(other);
  // A figure of one or two digits is in too many texts to say anything there.
  const holds = (one: string, other: string) =>
    same(one, other) || (Math.min(one.length, other.length) > 2 && (one.length > other.length ? bounded(one, other) : bounded(other, one)));
  return looked.some(({ expected }) => {
    if (expected.row !== undefined && !(row && bounded(row.text, expected.row))) return false;
    if (expected.row !== undefined && holds(value.value, expected.row)) return true;
    return checked(expected).some((wanted) => {
      const at = wanted.indexOf(': ');
      const heading = at > 0 ? wanted.slice(0, at) : undefined;
      // "Heading: value" speaks of the value under that heading alone.
      if (heading !== undefined && value.headings[0]) return same(value.headings[0], heading) && holds(value.value, wanted.slice(at + 2));
      // A label beside a value is read as its heading, and may be in the text here.
      return holds(value.value, wanted) || holds(text, wanted) || (heading !== undefined && holds(text, `${heading} ${wanted.slice(at + 2)}`));
    });
  });
}

const steps = (flow: Flow): Step[] => [...flow.steps, ...(flow.checks ?? []).flatMap((check) => check.steps ?? [])];

// What the flow calls the records it is about.
function namesIn(flow: Flow): string[] {
  const expected = [flow.expect, ...(flow.checks ?? []).map((check) => check.expect)];
  const rows = [...steps(flow), ...expected].flatMap((each) => ('row' in each && each.row !== undefined ? [each.row] : []));
  const texts = expected.flatMap(checked).filter((text) => (text.match(/\p{L}/gu)?.length ?? 0) >= 4);
  return [...new Set([...rows, ...texts])];
}

// Whether a place shows so much less than the other time that it may not have been all there.
const thin = (view: View, other: View) => other.rows.length - view.rows.length > 2 || view.lines.length * 2 < other.lines.length;

// The surveys of one run of "validate": flows of one role share what was there before them.
export function surveys(project: Project, browser: Browser, screens: Screen[]) {
  type Opened = Awaited<ReturnType<typeof openPage>> & { used: boolean; busy: boolean; moment: number };
  const pools = new Map<string, Opened[]>();
  const firsts = new Map<string, Map<string, View[]>>();
  const cache = new Map();
  // Whether the app follows a change of address by itself, by role, which spares loading it again.
  const follows = new Map<string, boolean>();
  // Told apart so that no page keeps what it read before a flow or a reset.
  let moment = 0;
  let wrote = false;
  const clean = async () => {
    await reset(project);
    moment++;
  };

  const opened = async (role: string): Promise<Opened> => {
    const pool = pools.get(role) ?? [];
    pools.set(role, pool);
    const free = pool.find((page) => !page.busy);
    if (free) return Object.assign(free, { busy: true });
    const { query = {}, storageState } = project.roles[role]!;
    const beforeWrite = async () => void (wrote = true);
    const page = { ...(await openPage({ project, browser, role: { name: role, query, storageState }, blocked: new BlockedLog(), cache, beforeWrite, fast: true })), used: false, busy: true, moment: -1 };
    pool.push(page);
    return page;
  };

  const load = async (opened: Opened, address: string) => {
    if (opened.used) await opened.restore();
    opened.used = true;
    await opened.goto(address).catch(() => opened.goto(address));
    opened.moment = moment;
  };
  const readPlace = async (opened: Opened, address: string, within: boolean): Promise<View[]> => {
    const { page, goto, settle } = opened;
    if (!within || opened.moment !== moment || !(await goto.within(address).then(() => true, () => false))) await load(opened, address);
    let { view, seen } = await viewOf(opened, address);
    const views = [view];
    const done = new Set((seen.tab ?? '').split(' | ').map(shape));
    while (views.length <= TABS) {
      const tab = seen.controls.find((control) => control.tab && control.layer === null && !control.disabled && control.name && !done.has(shape(control.name)));
      if (!tab) break;
      done.add(shape(tab.name!));
      // The next record may open with the tab this one was left on.
      opened.moment = -1;
      try {
        await act(page, settle, tab, { type: 'click' });
        await arrived(page, settle);
        ({ view, seen } = await viewOf(opened, address, tab.name!));
        views.push(view);
        if (view.path === views[0]!.path) continue;
      } catch {
        // A tab that cannot be opened is left out.
      }
      await goto(address);
      seen = await look(page);
    }
    return views;
  };

  // Reads addresses side by side, up to as many places as one survey has left. What cannot be read is left out.
  const readAll = async (role: string, addresses: string[], into: Map<string, View[]>, room: number) => {
    const queue = addresses.filter((address) => !into.has(address));
    if (!follows.has(role) && queue.length > 2) {
      // Told once, by whether a screen shows the same both ways.
      const page = await opened(role);
      const [from, to] = queue as [string, string];
      const same = async () => {
        await load(page, from);
        const known = page.page.url();
        await page.goto.within(to);
        const { view: within } = await viewOf(page, to);
        await load(page, to);
        const { view: loaded } = await viewOf(page, to);
        return known !== page.page.url() && within.path === loaded.path && within.rows.length + within.lines.length > 0 && !differences(within, loaded).length && !differences(loaded, within).length;
      };
      follows.set(role, await same().catch(() => false));
      page.busy = false;
    }
    const worker = async () => {
      if (!queue.length) return;
      const page = await opened(role);
      try {
        while (queue.length && room > 0) {
          const address = queue.shift()!;
          room--;
          const views = await readPlace(page, address, follows.get(role) ?? false).catch(() => []);
          room -= Math.max(0, views.length - 1);
          into.set(address, views);
        }
      } finally {
        page.busy = false;
      }
    };
    await Promise.all(Array.from({ length: Math.min(PAGES, queue.length) }, worker));
  };
  const placesIn = (views: Map<string, View[]>, addresses: Iterable<string>) => [...addresses].reduce((sum, address) => sum + (views.get(address)?.length ?? 0), 0);

  // Looks at the places of one flow. "before" is called right before it runs, and says whether the app
  // was left as a reset leaves it; "after" right after it passed.
  const survey = (flow: Flow) => {
    const { role } = flow;
    const own = screens.filter((screen) => screen.controls.some((control) => control.roles.includes(role)));
    const plain = new Set(own.filter((screen) => !screen.path.includes(':')).map((screen) => screen.path));
    const isRecord = (path: string) => !plain.has(path) && own.some(({ path: wanted }) => wanted.includes(':') && (wanted === screenPath(path) || matchesPath(wanted, path)));
    const gotos = [flow.start, ...steps(flow).flatMap((step) => ('goto' in step ? [step.goto] : [])), ...(flow.checks ?? []).map((check) => check.goto)];
    const names = namesIn(flow);
    // The records these links lead to, those that fewest others share a name with first.
    const recordsIn = (links: Link[]): string[] => {
      const found = links.filter((link) => isRecord(link.path));
      const rank = new Map<string, number>();
      for (const name of names) {
        const paths = new Set(found.filter((link) => link.says.some((text) => bounded(text, name))).map((link) => link.path));
        for (const path of paths) rank.set(path, Math.min(rank.get(path) ?? Infinity, paths.size));
      }
      return [...rank].sort((a, b) => a[1] - b[1]).map(([path]) => path);
    };

    const first = firsts.get(role) ?? new Map<string, View[]>();
    firsts.set(role, first);
    const places = new Set([...plain, ...gotos]);
    const trail: Link[] = [];
    const looked: Looked[] = [];
    let time = 0;
    let failure: string | undefined;
    const timed = async <T>(run: () => Promise<T>): Promise<T | undefined> => {
      const started = Date.now();
      try {
        return failure === undefined ? await run() : undefined;
      } catch (error) {
        failure = (error as Error).message.split('\n')[0]!;
        return undefined;
      } finally {
        time += Date.now() - started;
      }
    };
    const linksIn = (views: Map<string, View[]>) => [...places].flatMap((address) => (views.get(address) ?? []).flatMap((view) => view.links));
    // Reads what is not known yet of the app as a reset leaves it.
    const readFirst = async (addresses: string[]) => {
      if (addresses.every((address) => first.has(address))) return;
      await readAll(role, addresses, first, PLACES - placesIn(first, places));
    };

    return {
      looked,
      before: async () => {
        let ready = false;
        await timed(async () => {
          const known = () => [...places].every((address) => first.has(address));
          const more = () => recordsIn(linksIn(first)).forEach((address) => places.add(address));
          if (known()) more();
          if (known()) return;
          await clean();
          wrote = false;
          await readFirst([...places]);
          more();
          await readFirst([...places]);
          if (wrote) await clean();
          ready = true;
        });
        return ready;
      },
      // Takes note of a page the flow goes through.
      pass: async (page: Page) => {
        const { path, controls } = await look(page);
        trail.push(...linksOf(controls, new URL(page.url()).origin));
        if (isRecord(path)) places.add(path);
      },
      after: async (): Promise<Effects> => {
        const effects = await timed(async () => {
          moment++;
          const last = new Map<string, View[]>();
          const read = async () => readAll(role, [...places].filter((address) => !first.has(address) || first.get(address)!.length), last, PLACES - placesIn(last, places));
          await read();
          const links = [...linksIn(last), ...trail];
          for (const address of recordsIn(links)) places.add(address);
          await read();
          // What the flow led to is only known now, and was not looked at before it. And a place that
          // showed much less one of the two times is looked at once more.
          const lesser = (views: Map<string, View[]>, others: Map<string, View[]>) =>
            [...places].filter((address) => views.get(address)?.some((view) => others.get(address)?.some((other) => keyOf(view) === keyOf(other) && thin(view, other))));
          const again = lesser(last, first);
          if (again.length) {
            moment++;
            for (const address of again) last.delete(address);
            await readAll(role, again, last, again.length * TABS);
          }
          for (const address of lesser(first, last)) first.delete(address);
          const late = [...places].filter((address) => last.has(address) && !first.has(address));
          const linked = new Set(linksIn(first).map((link) => link.path));
          if (late.length) {
            await clean();
            await readAll(role, late, first, late.length * TABS);
          }
          return compare(first, last, places, links, linked, looked, isRecord);
        });
        const seconds = Math.max(1, Math.round(time / 1000));
        if (!effects) return { changed: [], looked: `could not look at what it changes: ${failure}` };
        const { changed, count, any, given, left } = effects;
        const more = left ? `; ${left} more were not looked at` : '';
        const many = `${count} ${count === 1 ? 'place' : 'places'}`;
        if (changed.length) return { changed, looked: `looked at ${many} before and after (${seconds} s)${more}` };
        return { changed, looked: `${any ? `every ${given ? 'other ' : ''}change found on ${many} is checked` : `no change was found on ${many}`}${more}` };
      },
    };
  };
  const close = async () => {
    for (const page of [...pools.values()].flat()) await page.context.close().catch(() => {});
  };
  return { survey, close };
}

function compare(
  first: Map<string, View[]>,
  last: Map<string, View[]>,
  places: Set<string>,
  links: Link[],
  linked: Set<string>,
  looked: Looked[],
  isRecord: (path: string) => boolean,
) {
  const found: { place: string; path: string; difference: Difference }[] = [];
  const pages: Change[] = [];
  let count = 0;
  const paths = new Set<string>();
  // What several addresses of a screen share, or a tab repeats of the page it is on, is told once.
  const told = new Set<string>();
  for (const address of places) {
    const views = last.get(address) ?? [];
    const path = pathOf(address);
    const then = new Map((first.get(address) ?? []).map((view) => [keyOf(view), view]));
    const [now, was] = [views[0], first.get(address)?.[0]];
    if (!now || !was) continue;
    // An address that leads somewhere else shows what is looked at there.
    if (now.path !== path && was.path !== path) continue;
    const other = isRecord(path) && now.title !== was.title;
    const link = links.find((each) => each.path === path && each.row !== undefined);
    count += views.length;
    paths.add(path);
    if (was.path !== path || (other && !linked.has(path))) {
      if (!looked.some((each) => each.path === path)) pages.push({ where: address, as: 'new', page: true, ...(link ? { row: short(link.row!) } : {}), texts: [] });
      continue;
    }
    if (now.path !== path || (other && linked.has(path) && !links.some((each) => each.path === path))) {
      pages.push({ where: address, as: 'gone', page: true, texts: [] });
      continue;
    }
    for (const view of views) {
      const before = then.get(keyOf(view));
      if (!before) continue;
      for (const difference of differences(before, view)) {
        const key = `${path}|${idOf(difference)}`;
        if (told.has(key)) continue;
        told.add(key);
        found.push({ place: placeOf(view), path, difference });
      }
    }
  }
  // What the layout repeats is on every screen, and checked wherever it is looked at.
  const repeated = new Map([...Map.groupBy(found, (each) => idOf(each.difference))].filter(([, same]) => {
    const on = new Set(same.map((each) => each.path)).size;
    return on > 2 && on >= paths.size * 0.8;
  }));
  const changed: Change[] = [];
  // Whether some of it was already given with what the checks show. What was said of a row is known of
  // that row alone, and what was said of a page of no more than one of its rows.
  let given = false;
  // A heading is parted from its value by a colon there, and may not be here.
  const plain = (text: string) => normalise(short(text)).replaceAll(': ', ' ');
  const isGiven = ({ path, expected, shown }: Looked, row: Row | undefined, text: string) => {
    if (!shown.some((each) => plain(each) === plain(text))) return false;
    if (expected.row !== undefined) return row !== undefined && bounded(row.text, expected.row);
    return !row || found.filter((each) => each.path === path && each.difference.texts.some((other) => plain(other.text) === plain(text))).length < 2;
  };
  const tell = (where: string, at: Looked[], { as, row, texts }: Difference) => {
    const left = texts.filter((each) => {
      if (covered(at, row, each)) return false;
      const known = at.some((one) => isGiven(one, row, each.text));
      given ||= known;
      return !known;
    });
    if (as === 'gone' ? at.some(({ expected }) => textsOf(expected.gone).some((text) => bounded(row!.text, text))) : texts.length && !left.length) return;
    const names = (text: string) => bounded(text, row!.label) || bounded(row!.text, text);
    if (as === 'new' && !texts.length && at.some(({ expected }) => [...textsOf(expected.row), ...textsOf(expected.text)].some(names))) return;
    const moved = as !== 'changed' && row!.near !== '' && found.some(({ place, difference: other }) => place === where && other.as === (as === 'new' ? 'gone' : 'new') && other.row!.label === row!.label);
    changed.push({ where, as, ...(row ? { row: row.label } : {}), ...(moved ? { near: row!.near } : {}), texts: left.map(({ text, was }) => ({ text: short(text), ...(was === undefined ? {} : { was: short(was) }) })) });
  };
  for (const [one] of repeated.values()) tell('every screen', looked, one!.difference);
  for (const { place, path, difference } of found) {
    if (!repeated.has(idOf(difference))) tell(place, looked.filter((each) => each.path === path), difference);
  }
  const left = [...places].filter((address) => !last.has(address)).length;
  return { changed: [...changed, ...pages], count, any: found.length > 0 || pages.length > 0, given, left };
}

const idOf = ({ as, row, texts }: Difference) => JSON.stringify([as, row?.list, row?.label, texts.map(({ text, was }) => [text, was])]);

export function effectLines({ changed, looked }: Effects): string[] {
  const places = [...Map.groupBy(changed, (change) => change.where)];
  const lines = places.slice(0, MOST_PLACES).flatMap(([where, changes]) => {
    let room = MOST_TEXTS;
    let more = 0;
    const said = changes.flatMap(({ as, row, near, page, texts }) => {
      if (room <= 0) return ((more += Math.max(1, texts.length)), []);
      const shown = texts.slice(0, room).map(({ text, was }) => `"${text}"${was === undefined ? '' : ` (was "${was}")`}`);
      more += texts.length - shown.length;
      room -= Math.max(1, shown.length);
      const start = `  changed and not checked, ${where}`;
      if (page) return [as === 'gone' ? `${start}: the page is gone` : `${start}: a new page${row === undefined ? '' : `, of the row "${row}"`}`];
      const from = near === undefined ? '' : ` in "${near}"`;
      if (as === 'gone') return [`${start}: the row "${row}"${from} is gone`];
      if (as === 'new') return [`${start}: new row "${row}"${from}${shown.length ? `: ${shown.join(', ')}` : ''}`];
      return [`${start}${row === undefined ? '' : ` in the row of "${row}"`}: ${shown.join(', ')}`];
    });
    return more ? [...said, `  changed and not checked, ${where}: and ${more} more`] : said;
  });
  const rest = places.length - MOST_PLACES;
  return [...lines, ...(rest > 0 ? [`  changed and not checked, on ${rest} more ${rest === 1 ? 'place' : 'places'}`] : []), `  ${looked}`];
}
