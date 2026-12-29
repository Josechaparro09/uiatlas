// Finds a control of the map on a page and uses it. Shared by "validate" and "walk".
import { setTimeout as sleep } from 'node:timers/promises';
import type { Page } from 'playwright';
import { screenPath, slug } from './explore/identity.ts';
import type { Message, Seen } from './explore/in-page.ts';
import { matchesPath } from './explore/paths.ts';
import { act, look, noChoice, type Snapshot } from './explore/session.ts';
import { holding, normalise } from './kinds.ts';
import type { Control, Screen, Step } from './schema.ts';

export interface Mapped {
  control: Control;
  screen: Screen;
  // The addresses of every screen that shows the control.
  paths: string[];
  // Controls with a name of their own, which a pattern that is nothing but data does not stand for.
  taken?: Control[];
  // The layers that were open before the last step: what it opened is looked in first.
  before?: Set<string | null> | undefined;
}

// Whether a control on the page goes by the name, or fits the pattern, that the map gives. The parts
// of a pattern in braces stand for any text.
export function called({ kind, name, aliases = [], pattern }: Control, seen: Pick<Seen, 'kind' | 'name' | 'spoken'>): boolean {
  if (seen.kind !== kind) return false;
  // The mark of a required field is no part of its name.
  const bare = (text: string) => normalise(text).replace(/^[*\u2217\u2731]\s*|\s*[*\u2217\u2731]$/g, '');
  const given = [seen.name, seen.spoken].flatMap((text) => (text ? [bare(text)] : []));
  if (name !== null) return [name, ...aliases].map(bare).some((wanted) => given.includes(wanted));
  if (pattern === undefined) return false;
  const expression = normalise(pattern)
    .split(/\{[^{}]*\}/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.+');
  const matching = new RegExp(`^${expression}$`);
  return given.some((text) => matching.test(text));
}

// Whether a pattern is nothing but data, such as "{text}": it says nothing that could be looked for.
export const bare = (control: Control) => /^\{[^{}]*\}$/.test(control.pattern?.trim() ?? '');

// Whether a text on the page, such as a message, says what the map calls a control. Any text would
// fit a pattern that is nothing but data.
export const tells = (control: Control, text: string) => (control.name !== null || !bare(control)) && called(control, { kind: control.kind, name: text });

// Whether a message is told by a control: by all it says, or by a part such as its title.
export const announces = (control: Control, message: Message) => [message.name, ...message.texts].some((text) => tells(control, text));

// A control told by its name or pattern alone: a locator written for them must not stand in for them.
// That of a message is the place of any message, which only says enough where nothing is checked by it.
export const strict = (mapped: Mapped, result = false): Mapped =>
  (mapped.control.name !== null || (mapped.control.pattern !== undefined && !(result && bare(mapped.control)))) && (result || mapped.control.locator !== '[role=status]')
    ? { ...mapped, control: { ...mapped.control, locator: undefined } }
    : mapped;

// Rows that hold the same text, each as far as it takes to tell it from the others.
export function rowsHolding(row: string, texts: string[]): string {
  const [first = ''] = texts;
  const same = Array.from(first).findIndex((letter, at) => texts.some((text) => text[at] !== letter));
  const from = Math.max(0, (same < 0 ? 0 : same) - 40);
  const shown = texts.slice(0, 4).map((text) => `"${from ? '...' : ''}${text.slice(from, from + 80)}${text.length > from + 80 ? '...' : ''}"`);
  return `${texts.length} rows or cards contain "${row}", where exactly one must: ${shown.join(', ')}${texts.length > 4 ? ', ...' : ''}`;
}

// "patience" is how long a list may take to offer a choice.
export async function perform(page: Page, settle: () => Promise<boolean>, step: Step, target: Seen, patience = 0): Promise<string | undefined> {
  try {
    if ('click' in step) await act(page, settle, target, { type: 'click' });
    else if ('fill' in step) await act(page, settle, target, { type: 'fill', value: step.example }, true);
    else if ('select' in step) {
      if (target.options && !target.options.some((option) => option.label === step.option)) return noChoice(step.option, target.options.map((option) => option.label));
      await act(page, settle, target, { type: 'select', value: step.option }, true, patience);
    }
    return undefined;
  } catch (error) {
    const why = (error as Error).message.split('\n')[0]!;
    return why.startsWith('it has no choice') ? why : `cannot be used: ${why}`;
  }
}

// The control on the page, or why it cannot be used. "appearing" also accepts a message that came and went.
export async function waitFor(
  page: Page,
  mapped: Mapped,
  patience: number,
  usable: boolean,
  appearing = false,
  row?: string,
  close?: () => Promise<boolean>,
): Promise<{ target: Seen; repeats: number } | string> {
  const deadline = Date.now() + patience;
  let closed = false;
  for (;;) {
    const snapshot = await look(page);
    const opened = mapped.before ? snapshot.controls.filter((control) => control.layer !== null && !mapped.before!.has(control.layer)) : [];
    let located = opened.length ? locate(mapped, opened, row) : undefined;
    if (!located?.matches.length) located = locate(mapped, snapshot.controls, row);
    const { matches, rows, repeats, candidates, names, byName } = located;
    // A popup that hides what lies behind it until it is closed.
    if (!matches.length && !closed && close) {
      closed = true;
      if (await close()) continue;
    }
    const [first] = matches;
    const ambiguous = matches.length > 1;
    const several = rows.length > 1;
    // Controls that go by different names are not one, so the first is never taken for them all.
    const differ = names.length > 1 && (byName || !several);
    if (first && !several && !ambiguous && !differ && !(usable && first.disabled)) return { target: first, repeats };
    if (!first && appearing && mapped.control.kind === 'other' && said(mapped.control, snapshot)) return { target: snapshot.controls[0]!, repeats: 0 };
    if (Date.now() > deadline) {
      if (differ) {
        const some = names.slice(0, 4).map((each) => `"${each}"`);
        return `ambiguous: ${repeats} controls match "${row}": ${some.join(', ')}${names.length > 4 ? ', ...' : ''}`;
      }
      if (several) return rowsHolding(row!, rows);
      if (row !== undefined && !first && candidates.length) {
        const texts = [...new Set(candidates.flatMap((candidate) => (candidate.row ? [candidate.row.text] : [])))];
        if (!texts.length && candidates.length > 1) return `none of those on the page has "${row}" in its name, and they are not in rows or cards`;
        if (!texts.length) return 'it is not repeated in rows or cards, so take "row" out of the step';
        const shown = texts.slice(0, 3).map((text) => `"${text.length > 40 ? `${text.slice(0, 37)}...` : text}"`);
        return `no row or card with this control contains "${row}" (0 matched); they contain ${shown.join(', ')}`;
      }
      if (ambiguous) return `ambiguous: ${matches.length} controls on the page match it`;
      return first ? 'disabled' : await whyMissing(page, mapped, snapshot.path);
    }
    await sleep(100);
  }
}

function said(control: Control, snapshot: Snapshot): boolean {
  const { guide, id, name, locator } = control;
  return snapshot.messages.some(
    (message) => (guide && message.guide === id) || announces(control, message) || (name === null && !bare(control) && locator === '[role=status]'),
  );
}

// Whether the words of a layer's id are those of its name on the page, in order.
function within(part: string, name: string): boolean {
  const words = name.split('-');
  let at = 0;
  return part.split('-').every((word) => (at = words.indexOf(word, at) + 1) > 0);
}

// By data-guide, then by kind and name, then by place. Rows that repeat one control count once.
// "rows" is what the rows that hold the wanted text say, "repeats" how often the control is there, and
// "candidates" where it is before "row" narrows it down. "names" are those of what "row" left, and
// "byName" says that their own names hold its text.
export function locate(
  { control, screen, taken }: Mapped,
  seen: Seen[],
  row?: string,
): { matches: Seen[]; rows: string[]; repeats: number; candidates: Seen[]; names: string[]; byName: boolean } {
  const { id, kind, name, locator, guide } = control;
  // The same name in a dialog and behind it: the id says which one was meant.
  // The id of a layer opened from a row leaves out the record that its name on the page may hold.
  const nearest = (found: Seen[]) => {
    const part = [screen.id, 'layout'].filter((prefix) => id.startsWith(`${prefix}.`)).map((prefix) => id.slice(prefix.length + 1).split('.')[0]!)[0];
    const inLayer = found.filter((s) => s.layer !== null && part !== undefined && within(part, slug(s.layer) || 'dialog'));
    const outside = found.filter((s) => s.layer === null);
    return inLayer.length ? inLayer : outside.length ? outside : found;
  };
  let matches: Seen[] = guide ? seen.filter((s) => s.guide === id) : [];
  if (!matches.length && (name !== null || control.pattern !== undefined)) matches = nearest(seen.filter((s) => called(control, s) && !(s.message && name === null && bare(control)) && !taken?.some((other) => called(other, s))));
  if (!matches.length && locator) {
    matches = seen.filter((s) => (locator === '[role=status]' ? s.message : s.kind === kind && s.locator === locator));
  }
  // A control with no name and nothing else to tell it by: the only one of its kind.
  if (!matches.length && name === null && control.pattern === undefined && !locator) {
    matches = nearest(seen.filter((s) => s.kind === kind && !s.name && !s.message));
  }
  // What only listens for clicks does not stand beside what looks like a control.
  if (matches.some((s) => !s.listens)) matches = matches.filter((s) => !s.listens);
  const candidates = matches;
  const distinct = (found: Seen[]) => [...new Map(found.map((s) => [normalise(s.name ?? ''), s.name ?? ''])).values()];
  let byName = false;
  if (row !== undefined) {
    const patterns = holding(row).map((source) => new RegExp(source, 'iu'));
    // 2 for a whole word, 1 for a part, 0 for neither.
    const level = (text: string | undefined) => {
      const at = patterns.findIndex((pattern) => pattern.test(normalise(text ?? '')));
      return at < 0 ? 0 : patterns.length - at;
    };
    const best = (of: (s: Seen) => number) => {
      const top = Math.max(0, ...candidates.map(of));
      return { top, found: top ? candidates.filter((s) => of(s) === top) : [] };
    };
    const own = best((s) => Math.max(level(s.name ?? undefined), level(s.spoken)));
    const around = best((s) => level(s.row?.text));
    // A text that all of them have in one same name does not tell them apart.
    byName = own.found.length > 0 && own.top >= around.top && (own.found.length < candidates.length || distinct(own.found).length > 1 || !around.found.length);
    matches = byName ? own.found : around.found;
  }
  const names = row === undefined ? [] : distinct(matches);
  const rows = row === undefined ? [] : [...new Map(matches.flatMap((s) => (s.row ? [[s.row.id, s.row.text] as const] : []))).values()];
  // Cards of different columns are not grouped together, but each in its own card is repetition too.
  const carded = row === undefined && matches.every((s) => s.row) && new Set(matches.map((s) => s.row!.id)).size === matches.length;
  // What a pattern with words of its own matches is that control as often as it is there.
  const worded = name === null && /[^\s{}]/.test((control.pattern ?? '').replace(/\{[^{}]*\}/g, ''));
  const one = Map.groupBy(matches, (s) => (carded || worded ? 'one' : (s.group ?? `#${s.index}`)));
  // Of the controls that are repeated, one that can be used.
  // Where data alone tells which, what is repeated is meant rather than what stands by itself.
  const repeated = name === null && bare(control) ? [...one.values()].filter((same) => same.length > 1) : [];
  const groups = repeated.length === 1 ? repeated : [...one.values()];
  return { matches: groups.map((same) => same.find((s) => !s.disabled) ?? same[0]!), rows, repeats: matches.length, candidates, names, byName };
}

async function whyMissing(page: Page, mapped: Mapped, path: string): Promise<string> {
  const { control, screen, paths } = mapped;
  if (locate(mapped, (await look(page, true)).controls).matches.length) return 'not visible';
  if (!paths.some((wanted) => wanted === screenPath(path) || matchesPath(wanted, path))) return `wrong page: it is on ${screen.path} but the page is ${path}`;
  const said = control.name ?? control.pattern;
  const what = said !== undefined && said !== null ? `${control.kind} named "${said}"` : `${control.kind} without a name`;
  return `not found: no ${what} is on the page ${path}`;
}
