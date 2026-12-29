// Invented data to fill forms with.
import { normalise } from '../kinds.ts';
import { slug } from './identity.ts';
import type { Seen } from './in-page.ts';

const day = (from: number) => new Date(from).toISOString().slice(0, 10);
const DAY = 86_400_000;
// A date to come, which is what most forms ask for.
const nextWeek = day(Date.now() + 7 * DAY);

const BY_TYPE: Record<string, string> = {
  email: 'alex.doe@example.com',
  number: '7',
  date: nextWeek,
  'datetime-local': `${nextWeek}T10:30`,
  time: '10:30',
  month: nextWeek.slice(0, 7),
  week: `${nextWeek.slice(0, 4)}-W30`,
  tel: '5550100123',
  url: 'https://example.com',
  password: 'Example-passw0rd',
};

// By what the field is called, or says about itself.
const BY_NAME: [RegExp, string][] = [
  [/e-?mail|correo/i, 'alex.doe@example.com'],
  [/phone|tel[eé]fono|m[oó]vil|mobile/i, '5550100123'],
  [/\burl\b|website|sitio web/i, 'https://example.com'],
  [/post(al)? ?code|\bzip\b|c[oó]digo postal/i, '110111'],
  [/tax|\bnit\b|\bvat\b|\brut\b|identification|documento|c[eé]dula/i, '900123456'],
  [/percent|porcentaje|%|descuento|discount/i, '10'],
  [/\btime\b|\bhora\b/i, '10:30'],
  [/date|fecha/i, nextWeek],
  [/amount|quantity|price|age|number|cantidad|precio|monto|total|edad/i, '7'],
  [/name|nombre/i, 'Alex Doe'],
];
const BY_AUTOCOMPLETE: Record<string, string> = {
  email: 'alex.doe@example.com',
  tel: '5550100123',
  url: 'https://example.com',
  'postal-code': '110111',
  name: 'Alex Doe',
  'given-name': 'Alex',
  'family-name': 'Doe',
  'new-password': 'Example-passw0rd',
  'current-password': 'Example-passw0rd',
  'one-time-code': '123456',
};
// Tried against a pattern, in this order.
const SHAPES = ['7', '10', '1234', '12345', '110111', '123456', '900123456', '900123456-7', '5550100123', 'ABC', 'abc', 'AB1234', 'ABC123', 'ABC-123', 'ABC-1234', 'A1B2C3', 'AB-123456', 'Alex Doe', '10:30', nextWeek];

export const isSearch = (control: Seen) =>
  control.inputType === 'search' || /\b(search|filter|find|buscar|filtrar)/i.test(control.name ?? (control.kind === 'textbox' ? (control.spec?.hint ?? '') : ''));
export const NO_MATCH = 'zzz-no-match';

// A field filled earlier in the same form.
export interface Filled {
  name: string;
  type: string;
  value: string;
}

const FIRST = /\b(from|start|since|min|minimum|lowest|cheapest|desde|inicio|m[ií]nimo)\b/i;
const LAST = /\b(to|until|end|max|maximum|highest|hasta|fin|m[aá]ximo)\b/i;
const DAYS = /^\d{4}-\d\d-\d\d/;
const RANGE = /(?<![\w.-])(\d{1,6})\s*(?:-|\u2013|to|and|a|y)\s*(\d{1,6})(?![\w.-])/i;
const DATED = /^(date|datetime-local|month|segments)$/;
// A format such as "mm/dd/yyyy" or "dd.mm.aaaa", or a date written like it.
const WRITTEN = /\b(?:(?:mm|dd)([/.-])(?:mm|dd)\1(?:yyyy|aaaa)|(?:yyyy|aaaa)([/.-])mm\2dd)\b/i;
const PARTS = /y{4}|a{4}|mm|dd/gi;

// A date written in a format, or already in ISO, as ISO.
function isoOf(value: string, format: string): string {
  if (DAYS.test(value)) return value.slice(0, 10);
  const order = format.match(PARTS)!.map((part) => part[0]!.toLowerCase());
  const numbers = value.split(/\D+/);
  const part = (letters: string) => numbers[order.findIndex((letter) => letters.includes(letter))];
  return `${part('ya')}-${part('m')}-${part('d')}`;
}

// A plain box may say that it takes a time by how it asks for one.
export const TIMED = /^hh?[:.h]mm/i;

export function valueFor(control: Seen, earlier: Filled[] = []): string {
  if (isSearch(control)) return 'a';
  const type = control.inputType ?? '';
  const name = control.name ?? '';
  const { hint = '', pattern = '', minLength = 0, maxLength = 0, autocomplete = '' } = control.spec ?? {};
  const byType = BY_TYPE[type];
  if (control.kind === 'date' || DATED.test(type)) {
    // Each date of a form is later than the one before it, as a stay or a period asks.
    const last = earlier.findLast((field) => DATED.test(field.type) || field.type === 'date');
    let value = type === 'segments' ? nextWeek : (byType ?? nextWeek);
    if (last) {
      const next = day(Date.parse(last.value.slice(0, 10)) + DAY);
      value = value.length > 10 ? `${next}${value.slice(10)}` : next.slice(0, value.length);
    }
    return within(control, value);
  }
  if (type === 'time' || TIMED.test(hint)) {
    const last = earlier.findLast((field) => field.type === 'time' || /^\d\d:\d\d$/.test(field.value));
    return within(control, last ? `${String(Math.min(23, Number(last.value.slice(0, 2)) + 1)).padStart(2, '0')}${last.value.slice(2)}` : '10:30');
  }
  // A field that says how a date is written, such as "mm/dd/yyyy", is given one written that way.
  const written = WRITTEN.exec(hint);
  if (written) {
    const last = earlier.findLast((field) => DAYS.test(field.value) || /^\d\d[/.-]\d\d[/.-]\d{4}$/.test(field.value));
    const [year, month, date] = (last ? day(Date.parse(isoOf(last.value, written[0])) + DAY) : nextWeek).split('-');
    return written[0].replace(/y{4}|a{4}/i, year!).replace(/mm/i, month!).replace(/dd/i, date!);
  }
  // A date picker that is a text field still takes later dates one after the other.
  if (/date|fecha/i.test(name)) {
    const last = earlier.findLast((field) => DAYS.test(field.value));
    if (last) return day(Date.parse(last.value.slice(0, 10)) + DAY);
  }
  const suggested = control.spec?.suggestions?.[0];
  if (suggested !== undefined) return suggested;
  const said = `${name} ${hint}`;
  let value = byType ?? BY_AUTOCOMPLETE[autocomplete] ?? BY_NAME.find(([wanted]) => wanted.test(name))?.[1] ?? BY_NAME.find(([wanted]) => wanted.test(hint))?.[1] ?? 'Example text';
  // A range the field states in words: "Quantity (2-4)", "From 2 to 4".
  const range = RANGE.exec(said);
  const inRange = (given: string) => (range && /^\d+$/.test(given) && (Number(given) < Number(range[1]) || Number(given) > Number(range[2])) ? range[1]! : given);
  if (type === 'number') {
    if (!/^-?\d+(\.\d+)?$/.test(value)) value = '7';
    const low = earlier.findLast((field) => field.type === 'number');
    if (low && LAST.test(said) && FIRST.test(low.name)) value = String(Number(low.value) + 1);
    return within(control, inRange(value));
  }
  value = inRange(value);
  if (pattern) {
    const shape = matcher(pattern);
    if (shape && !shape.test(value)) value = SHAPES.find((candidate) => shape.test(candidate)) ?? value;
  }
  if (minLength > value.length) value = value.padEnd(minLength, /^\d+$/.test(value) ? '1' : 'a');
  if (maxLength && value.length > maxLength) value = value.slice(0, maxLength);
  return value;
}

function matcher(pattern: string): RegExp | undefined {
  try {
    return new RegExp(`^(?:${pattern})$`, 'v');
  } catch {
    return undefined;
  }
}

// Within what the field accepts.
function within({ inputType, min, max }: Seen, value: string): string {
  const numeric = inputType === 'number';
  const below = (a: string, b: string) => (numeric ? Number(a) < Number(b) : a < b);
  if (min && below(value, min)) return min;
  if (max && below(max, value)) return max;
  return value;
}

// How the field says a date is written in it, such as "mm/dd/yyyy".
export const writtenAs = (field: Seen) => WRITTEN.exec(field.spec?.hint ?? '')?.[0];

// The value the config gives for a field, by its data-guide, its label, or the id the map gives it.
// The values for the screen at a path: those of every screen, and over them those given under it,
// where ":id" or the like stands for any one part.
export function valuesAt(values: Record<string, string | Record<string, string>>, path: string): Record<string, string> {
  const found: Record<string, string> = {};
  const own: Record<string, string> = {};
  const parts = path.split('/').filter(Boolean);
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'string') {
      found[key] = value;
      continue;
    }
    const wanted = key.split('/').filter(Boolean);
    if (wanted.length === parts.length && wanted.every((part, index) => part.startsWith(':') || part === parts[index])) Object.assign(own, value);
  }
  // What the screen says replaces what every screen says of the same field.
  for (const key of Object.keys(own)) for (const other of Object.keys(found)) if (normalise(other) === normalise(key)) delete found[other];
  return { ...found, ...own };
}

export function givenValue(control: Seen, values: Record<string, string>): string | undefined {
  const name = control.name;
  const found = Object.entries(values).find(
    ([key]) => key === control.guide || (name !== null && (normalise(key) === normalise(name) || key.split('.').at(-1) === slug(name))),
  );
  return found?.[1];
}
