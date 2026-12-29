// What to give a field of a form: the ladder of values for it, in the way the field writes them, and
// what a form that was refused says against each of its fields.
import type { SourceRules } from '../scan/constraints.ts';
import type { formState, Seen } from './in-page.ts';
import { candidates, checks, plain, tied, type Space, type Told } from './ladder.ts';
import { TIMED, valueFor, writtenAs, type Filled } from './values.ts';

export type FormState = ReturnType<typeof formState>;

export function spaceOf(field: Seen): Space {
  const type = field.inputType ?? '';
  if (type === 'month') return 'month';
  if (type === 'time' || TIMED.test(field.spec?.hint ?? '')) return 'time';
  if (field.kind === 'date' || field.picker || /^(date|datetime-local|week|segments)$/.test(type) || writtenAs(field)) return 'date';
  if (type === 'number' || field.spec?.quantity) return 'number';
  return 'text';
}

const spaceOfValue = ({ type, value }: Filled): Space =>
  /^\d{4}-\d\d-\d\d|^\d\d[/.-]\d\d[/.-]\d{4}$/.test(value) || type === 'date' ? 'date' : type === 'time' ? 'time' : type === 'number' ? 'number' : 'text';

// A date written any way, as ISO.
const iso = (value: string, format?: string) => {
  const written = /^(\d\d)[/.-](\d\d)[/.-](\d{4})$/.exec(value);
  if (!written) return value;
  const monthFirst = /^mm/i.test(format ?? '');
  const [, first, second, year] = written;
  return `${year}-${monthFirst ? first : second}-${monthFirst ? second : first}`;
};

// A value of the ladder, written as the field takes it.
function asField(field: Seen, value: string): string {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return value;
  const format = writtenAs(field);
  if (format) {
    const [year, month, day] = value.split('-');
    return format.replace(/y{4}|a{4}/i, year!).replace(/mm/i, month!).replace(/dd/i, day!);
  }
  const type = field.inputType ?? '';
  if (type === 'datetime-local') return `${value}T10:30`;
  if (type === 'week') return `${value.slice(0, 4)}-W${String(Math.ceil((Date.parse(value) - Date.parse(`${value.slice(0, 4)}-01-01`)) / 604_800_000) || 1).padStart(2, '0')}`;
  return value;
}

// Whether the field, as written, takes it at all.
function fits(field: Seen, value: string): boolean {
  const { pattern = '', maxLength = 0 } = field.spec ?? {};
  if (maxLength && value.length > maxLength) return false;
  if (field.inputType === 'number') return /^-?\d+(\.\d+)?$/.test(value) && !(field.min && Number(value) < Number(field.min)) && !(field.max && Number(value) > Number(field.max));
  if (spaceOf(field) === 'date') {
    const day = iso(value, writtenAs(field)).slice(0, 10);
    return !(field.min && day < field.min.slice(0, 10)) && !(field.max && day > field.max.slice(0, 10));
  }
  if (!pattern) return true;
  try {
    return new RegExp(`^(?:${pattern})$`, 'v').test(value);
  } catch {
    return true;
  }
}

export interface About {
  // The messages shown about the field, or about the form as a whole.
  said: string[];
  // Lines the field shows from the start, such as its description.
  notes: string[];
  // The text of the form.
  around: string[];
}

export const NOTHING: About = { said: [], notes: [], around: [] };

// The values to try in a field, best first.
export function ladder(field: Seen, source: SourceRules, about: About, earlier: Filled[]): string[] {
  const space = spaceOf(field);
  const { hint = '', pattern = '', autocomplete = '', minLength = 0, maxLength = 0 } = field.spec ?? {};
  const names = [field.spec?.key, field.guide ?? undefined];
  const description = [field.name ?? '', hint, ...about.notes].filter(Boolean);
  const rules = tied(source, names, field.name, [...about.said, ...about.notes, hint]);
  let usual = valueFor(field, earlier);
  if (field.spec?.digits && !/^[\d.,+ -]+$/.test(usual)) usual = '7';
  const told: Told = {
    space,
    said: about.said,
    about: description.join(' '),
    rules,
    loose: space === 'text' ? source.rules.filter((rule) => !rules.includes(rule)) : [],
    others: earlier.toReversed().map((item) => ({ value: iso(item.value), space: spaceOfValue(item), type: item.type })),
    around: about.around,
    type: field.inputType ?? field.kind,
    digits: field.spec?.digits === true,
  };
  let list = candidates(told);
  if (pattern) list = [...candidates({ ...told, rules: [{ keys: [], messages: [], patterns: [{ source: `^(?:${pattern})$`, flags: '' }], numbers: [], lengths: [], texts: [], formats: [], judges: [], file: '' }, ...rules] }), ...list];
  // Where nothing was said of it, what fields of its kind usually take goes first.
  if (!about.said.length && !rules.length && !pattern && !/\d/.test(hint)) list = [usual, ...list];
  else list = [...list.slice(0, 6), usual, ...list.slice(6)];
  let values = [...new Set(list.map((value) => asField(field, value)))].filter((value) => fits(field, value));
  if (space === 'text') {
    values = values.map((value) => (value.length < minLength ? value.padEnd(minLength, /^\d+$/.test(value) ? '1' : 'a') : value));
  }
  return values.length ? [...new Set(values)] : [asField(field, usual).slice(0, maxLength || undefined)];
}

// Words that a message about a wrong value has, whenever it shows.
const WRONG = /inval|invalid|no valid|not valid|requir|obligatori|\bdebe|\bmust\b|incorrect|\berror|falta|missing|elija|escriba|choose|enter a/;

// What a form says against each field after being sent: whether it marks it, and the lines it shows
// by it that were not there before anything was given.
export function complaints(state: FormState, initial: FormState, pristine: (field: Seen) => Set<string> | undefined, fields: Seen[], given: (field: Seen) => string | undefined) {
  return fields.map((field, index) => {
    const now = state.fields[index]!;
    const held = given(field);
    const clean = pristine(field);
    const before = new Set(initial.fields[index]?.text.split(' | '));
    // Said in red, and not so before anything was given.
    const red = now.red.filter((line) => !clean?.has(line));
    const invalid = now.invalid || red.length > 0;
    const lines = now.text
      .split(' | ')
      .filter(Boolean)
      // What was there when empty, or is what was given, is not said against it.
      .filter((line) => !clean?.has(line) && !(held && line.includes(held)) && !field.options?.some((option) => option.label === line))
      // A field that says it is wrong may have said why as soon as it was filled.
      .filter((line) => invalid || !before.has(line) || WRONG.test(plain(line)));
    return { invalid, lines };
  });
}

// Whether what is said asks for the same as another field.
export const matches = (said: string[]) => said.some((line) => /coincid|match|the same|igual|identic/.test(plain(line)));

// How likely what is said is about a field: by the words of its name, and by what kind of value it
// speaks of.
export function related(field: Seen, said: string[]): number {
  const text = plain(said.join(' '));
  if (!text) return 0;
  const words = plain(field.name ?? '').split(/\W+/).filter((word) => word.length > 3);
  const space = spaceOf(field);
  const kind = {
    date: /date|fecha|\bdia|\bday|past|futur|month|\bmes|\bano|year|vigen|expir|venc/,
    month: /month|\bmes|expir|venc/,
    time: /\d:\d\d|hora|time/,
    number: /\d|minim|maxim|between|entre|multipl|amount|valor/,
    text: /caracter|character|digit|letra|letter|palabra|word|format|valid/,
  }[space];
  return words.filter((word) => text.includes(word.slice(0, 5))).length * 2 + (kind.test(text) ? 1 : 0);
}

// The fields that a message of the source, shown now, is written for.
export function blamed(source: SourceRules, shown: string[], fields: Seen[]): number[] {
  const spoken = shown.map(plain);
  const rules = source.rules.filter((rule) => rule.messages.some((message) => message.length >= 8 && spoken.some((line) => line.includes(plain(message)))));
  return fields.flatMap((field, index) => {
    const names = [field.spec?.key, ...(field.name ? (source.labels.get(field.name.toLowerCase()) ?? []) : [])].map((name) => name?.toLowerCase());
    return rules.some((rule) => checks(rule, names)) ? [index] : [];
  });
}
