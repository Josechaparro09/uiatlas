// The values worth trying in a field, best first: what the source says it takes, what the field and
// its messages say, what fields of its kind usually take, and then a varied list. It reasons about
// kinds of rule (lengths, ranges, ages, windows of dates, formats shown, other fields), not about any
// particular one.
import { normalise } from '../kinds.ts';
import type { Constraint, SourceRules } from '../scan/constraints.ts';
import { matching } from './pattern.ts';

export type Space = 'date' | 'month' | 'time' | 'number' | 'text';

export interface Told {
  space: Space;
  // The messages the form shows about the field, or as a whole.
  said: string[];
  // What the field is called and says of itself.
  about: string;
  // What the source checks of it, and what it checks of names that no field was found to have.
  rules: Constraint[];
  loose: Constraint[];
  // The other values of the form, the latest first.
  others: { value: string; space: Space; type: string }[];
  // The text of the form, which may hold figures that a value goes by.
  around: string[];
  // The keyboard it asks for, or the type of the input.
  type: string;
  digits: boolean;
}

// What the source checks of a field: by the names its value goes by, or by what is said about it.
export function tied(source: SourceRules, names: (string | undefined)[], name: string | null, said: string[]) {
  const keys = new Set([...names, ...(name ? (source.labels.get(normalise(name)) ?? []) : [])].filter(Boolean).map((key) => key!.toLowerCase()));
  const spoken = said.map(plain);
  const byKey = source.rules.filter((rule) => checks(rule, [...keys]));
  const byMessage = source.rules.filter(
    (rule) => !byKey.includes(rule) && rule.messages.some((message) => message.length >= 8 && spoken.some((line) => line.includes(plain(message)))),
  );
  return [...byKey, ...byMessage];
}

// Whether a rule is written for a field of one of these names. One that is written for a name is not
// for the other names it reads.
export const checks = (rule: Constraint, names: (string | undefined)[]) =>
  (rule.of !== undefined ? [rule.of] : rule.keys).some((key) => names.includes(key.toLowerCase()));

export const plain = (text: string) => text.normalize('NFD').replace(/\p{M}+/gu, '').replace(/\s+/g, ' ').toLowerCase();

const DAY = 86_400_000;
const today = () => {
  const now = new Date();
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
};
export const dayFrom = (from: number) => new Date(today() + Math.round(from) * DAY).toISOString().slice(0, 10);
// A week ahead, or the Monday after where that falls on a weekend, which few bookings take.
const nextWeek = () => dayFrom(7 + ([2, 1][[6, 0].indexOf(new Date(dayFrom(7)).getUTCDay())] ?? 0));
const yearsAgo = (years: number, days = 0) => dayFrom(-Math.round(years * 365.2425) - days);

const DIGITS = '1234567890';
const run = (chars: string, length: number) => chars.repeat(Math.ceil(length / chars.length)).slice(0, length);
const digits = (length: number, start = '') => (start + run(DIGITS, length)).slice(0, length);
const letters = (length: number) => run('ABCDEFGHJKLM', length);
const SENTENCE = 'I would like to request this service as soon as it is possible, thank you very much for your help with it.';
const words = (count: number) => run(`${SENTENCE} `.repeat(3), 2000).split(' ').slice(0, count).join(' ');
const phrase = (length: number) => run(`${SENTENCE} `, length).replace(/ $/, 'a');

const COUNTS: Record<string, number> = {
  a: 1, an: 1, un: 1, una: 1, one: 1, uno: 1, two: 2, dos: 2, three: 3, tres: 3, four: 4, cuatro: 4, five: 5, cinco: 5, six: 6, seis: 6,
  seven: 7, siete: 7, eight: 8, ocho: 8, nine: 9, nueve: 9, ten: 10, diez: 10, eleven: 11, once: 11, twelve: 12, doce: 12, fifteen: 15, quince: 15,
  twenty: 20, veinte: 20,
};
const COUNT = `(\\d{1,4}|${Object.keys(COUNTS).sort((a, b) => b.length - a.length).join('|')})`;
const countOf = (text: string) => COUNTS[text] ?? Number(text);

const DATES = /\b\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}\b/g;
const TIMES = /\b([01]?\d|2[0-3]):[0-5]\d\b/g;
// 1.000.000, 1,000 or 3.5
const NUMBERS = /(?<![\w.,])-?\d{1,3}(?:([.,])\d{3}(?!\d))(?:\1\d{3}(?!\d))*|(?<![\w])-?\d+(?:[.,]\d+)?/g;
const numbersIn = (text: string) =>
  [...text.replace(DATES, ' ').replace(TIMES, ' ').matchAll(NUMBERS)].map(([found, grouped]) => Number(grouped ? found.replaceAll(grouped, '') : found.replace(',', '.')));

// How many characters, of what kind, a message asks for.
const LENGTH = new RegExp(
  `${COUNT}(?:\\s*(?:-|a|to|and|y|o|or|al)\\s*${COUNT})?\\s+(?:(?:capital|uppercase|lowercase)\\s+)?(digitos?|digits?|numeros?|numbers?|cifras|caracteres|characters|chars|letras|letters|palabras|words)\\b`,
  'g',
);
// The parts of a code, in the order a message names them.
const PART = new RegExp(
  `(?:(?<![\\w])${COUNT}\\s+(?:(?:capital|uppercase)\\s+)?(digitos?|digits?|numeros?|numbers?|cifras|letras?|letters?)\\b(?:\\s+(?:mayusculas?|capitales))?|\\b(guion|dash|hyphen)\\b|\\b(?:letras?|letters?) (?:de la |from )?([a-z]) (?:a la|to|a) [a-z]\\b)`,
  'g',
);

function composed(text: string, original: string): string[] {
  const parts: string[] = [];
  let classes = 0;
  for (const [, count, of, dash, first] of text.matchAll(PART)) {
    if (dash) parts.push('-');
    else if (first) parts.push(first.toUpperCase());
    else {
      parts.push(/^(letra|letter)/.test(of!) ? letters(countOf(count!)) : digits(countOf(count!)));
      classes++;
    }
  }
  if (!classes) return [];
  // Letters written as they must be, such as "SN followed by 8 digits".
  const prefix = /(?:^|\s)(?:an?\s|una?\s)?([A-Z]{1,6}-?)\s+(?:followed by|seguido de|y\s|and\s)/.exec(original)?.[1] ?? '';
  const joined = parts.join('');
  return [prefix + joined, prefix + parts.join('-'), joined];
}

const PREFIX = /(?:starts? with|begins? with|empie(?:ce|za) (?:por|con)|empezar (?:por|con)|comenzar (?:por|con)|comienz[ae] (?:por|con)|iniciar? (?:por|con))\s+(?:(?:the|an?|el|la)\s+)?["“'«]?([^\s"”'»,;]+)/i;
const SUFFIX = /(?:ends? (?:with|in)|ending in|termin(?:e|a|ar|ado) (?:en|con))\s+["“'«]?([^\s"”'»,;]+)/i;
const EXAMPLE = /(?:e\.g\.|\bej\b\.?:?|\beg\b\.?|example:?|ejemplo:?|\blike\b|\bcomo\b|such as|format[o]?:?|\buse\b)\s+(.+)$/i;

// A shape such as AAA00A, 000-00-0000 or HH:MM, filled in.
const filled = (shape: string) =>
  shape
    .replace(/HH/g, '10')
    .replace(/(?<=:)MM/g, '30')
    .replace(/[A]+|X+/g, (run) => letters(run.length))
    .replace(/[09#]+/g, (run) => digits(run.length));

// What the message shows a value to look like.
function shown(line: string): string[] {
  const found: string[] = [];
  const text = line.replace(/[.\s]+$/, '');
  const trimmed = (token: string) => {
    const bare = token.replace(/^["“'«]+|["”'».,;:]+$/g, '');
    // Parentheses are part of a value that has both, such as a phone number.
    return /^\(.*\)/.test(bare) ? bare : bare.replace(/^\(+|\)+$/g, '');
  };
  const example = EXAMPLE.exec(text)?.[1];
  if (example) {
    const tokens = example.split(/\s+/).map(trimmed);
    for (const value of [trimmed(example), tokens.slice(0, 2).join(' '), tokens[0]!]) {
      if (!/[\d@#/]|^[A-Z]{3,}|\./.test(value)) continue;
      if (/^[A0X9#HM(][AX09#HM:\-/ .()]*$/.test(value)) found.push(filled(value));
      found.push(value);
    }
  }
  for (const token of text.split(/\s+/).map(trimmed)) {
    if (/^@[\w-]+(\.[a-z]+)+$/i.test(token)) found.push(`alex.doe${token}`);
    else if (/^(\.[a-z]{2,})+$/i.test(token)) found.push(`alex.doe@example${token}`, `example${token}`);
    else if (/^[a-z]+:\/\/$/i.test(token)) found.push(`${token}example.com`);
    else if (/^[A-Z]{2,}[\w-]*-$/.test(token)) found.push(...[4, 5, 6, 3, 8].map((length) => token + digits(length)));
    else if (/^(?=.*\d)(?=.*[A-Za-z#@_-])[\w#@.:/-]{3,}$/.test(token)) found.push(token);
    else if (/^[A0X9#]{3,}(-[A0X9#]+)*$/.test(token)) found.push(filled(token));
  }
  const prefix = PREFIX.exec(line)?.[1];
  if (prefix) {
    const total = Number(/(\d+)\s*(?:digit|digito|numero|caracter|character)/i.exec(plain(line))?.[1] ?? 0);
    const after = Number(/(?:followed by|seguido de|y)\s+(\d+)/i.exec(plain(line))?.[1] ?? 0);
    if (after) found.unshift(prefix + digits(after));
    if (/^\d+$/.test(prefix) && total) found.unshift(digits(total, prefix));
    found.push(...[10, 8, 6, 5].map((length) => digits(length, prefix)), `${prefix}${digits(5)}`, `${prefix}example.com`, `${prefix} 10 # 5-20`);
  }
  const suffix = SUFFIX.exec(line)?.[1];
  if (suffix) found.push(suffix.startsWith('@') ? `alex.doe${suffix}` : `alex.doe${suffix.startsWith('.') ? '@example' : ''}${suffix}`);
  return found;
}

function byLength(text: string): string[] {
  const found: string[] = [];
  const least = /al menos|minimo|at least|or more|o mas|no menos|como minimo/.test(text);
  const most = /no mas de|maximo|at most|no more|up to|hasta|como maximo/.test(text);
  const parts = [...text.matchAll(LENGTH)];
  for (const [, low, high, of] of parts) {
    const [a, b] = [countOf(low!), high ? countOf(high) : undefined];
    const lengths = b !== undefined ? [a, b, Math.round((a + b) / 2)] : most && !least ? [a, a - 1, Math.ceil(a / 2)] : least ? [a, a + 1, a + 4] : [a, a + 1, a - 1];
    for (const length of lengths.filter((length) => length > 0 && length <= 500)) {
      if (/^(palabra|word)/.test(of!)) found.push(words(length));
      else if (/^(letra|letter)/.test(of!)) found.push(letters(length), letters(length).toLowerCase(), `A${run('lexander', length - 1)}`);
      else if (/^(digit|numer|number|cifra)/.test(of!)) found.push(digits(length), digits(length, '3'));
      else found.push(phrase(length), digits(length), letters(length), digits(length, '3'));
    }
  }
  // A range of lengths said with no noun to the first, "of 3 to 4".
  return found;
}

const NEGATED_FUTURE = /no puede ser (?:una fecha )?(?:futur|posterior)|cannot be (?:in the )?(?:future|later than today)|not be in the future|no (?:debe|puede) estar en el futuro/;
const PAST = /pasad|\bpast\b|anterior a hoy|before today|already|ya (?:termin|pas|ocurr)|terminado|\bover\b|ultimos?|last \d/;
const FUTURE = /futur|posterior a hoy|after today|despues de hoy|a partir de|upcoming|proxim|\bnext\b|\bahead\b|from today|desde hoy|vigen|valid (?:for|until)|vencid|expir|venc|anticipacion|antelacion|preaviso|notice|or later|o despues/;
const LATER = /posterior|despues|after|later|mayor (?:que|a)|greater|more than the|superior|exceed the minimum/;
const EARLIER = /anterior|antes de|before|menor (?:que|a)|less than|no puede (?:ser mayor|superar|exceder)|cannot (?:be more|exceed)|supera|exceeds|balance|saldo/;
const SAME = /coincid|match|same|igual|iguales|identic/;
const UNDER = /menor(?:es)? de|under|younger|menos de|below|debajo/;

// What may not be before something comes after it.
const NOT_EARLIER = /(?:no (?:puede|debe) ser|(?:cannot|can't|must not|should not|may not) be) (?:anterior|antes|before|earlier)(?: than| de| a)?/g;

function dates(told: Told, said: string): string[] {
  const text = said.replace(NOT_EARLIER, 'posterior a');
  const found: string[] = [];
  const negated = NEGATED_FUTURE.test(text);
  const others = told.others.filter((other) => other.space === 'date');
  const after = (base: string, days: number) => new Date(Date.parse(base) + days * DAY).toISOString().slice(0, 10);
  const days = Number(/(\d+)\s*(?:dias|days)/.exec(text)?.[1] ?? 0);
  if (others.length && SAME.test(text)) found.push(...others.map((other) => other.value));
  const beyond = text.replace(/or later|o despues|o mas tarde/g, '');
  if (others.length && (LATER.test(beyond) || (days && /despues|after|posterior|desde la|from the/.test(beyond))) && !/hoy|today/.test(text)) {
    for (const other of others) found.push(...[1, Math.ceil(days / 2), days, days + 1, 7].filter((step) => step > 0).map((step) => after(other.value, step)));
  }
  if (others.length && EARLIER.test(text) && !negated) for (const other of others) found.push(after(other.value, -1), after(other.value, -30));
  const age = Number(/(\d+)\s*(?:anos|years)/.exec(text)?.[1] ?? /(?:edad|age)\D{0,30}?(\d+)/.exec(text)?.[1] ?? 0);
  if (age && age < 130) {
    // Just past the limit first: forms that ask an age often ask more of the youngest they take.
    const ages = UNDER.test(text) ? [age - 2, Math.ceil(age / 2), 1] : [age + 1, age + 3, age + 10, 30, age - 2];
    found.push(...ages.filter((years) => years > 0).map((years) => yearsAgo(years, 40)));
  } else if (/mayor de edad|adult/.test(text)) found.push(yearsAgo(30), yearsAgo(20));
  if (days) {
    const past = /ultimos|last|past|pasados|hace/.test(text);
    const within = /proximos|next|within|dentro|no mas de|maximo|at most|hasta/.test(text);
    found.push(...(past ? [-Math.ceil(days / 2), -1] : within ? [Math.ceil(days / 2), 1, days] : [days + 2, days + 10, days * 2]).map(dayFrom));
  }
  if (negated || (PAST.test(text) && !FUTURE.test(text))) found.push(...[-10, -100, -1, -400, -1200, -3000].map(dayFrom));
  else if (FUTURE.test(text)) found.push(nextWeek(), ...[40, 7, 1, 400, 120].map(dayFrom));
  if (/fin de semana|weekend|habil|working day|laborable|business day|weekday/.test(text)) {
    for (let at = 1; at <= 9; at++) if (![0, 6].includes(new Date(dayFrom(at)).getUTCDay())) found.push(dayFrom(at));
  }
  if (/nacimiento|birth|born|nacid/.test(plain(told.about))) found.push(...[30, 20, 8, 66, 5, 16, 12, 45, 1].map(yearsAgo));
  return found;
}

function months(told: Told, text: string): string[] {
  const past = NEGATED_FUTURE.test(text) || (PAST.test(text) && !/vencid|expir/.test(text));
  const ahead = [dayFrom(400), dayFrom(62), dayFrom(800)];
  const back = [dayFrom(-62), dayFrom(-200), dayFrom(-500)];
  return [...(past ? [...back, ...ahead] : [...ahead, ...back]), dayFrom(0)].map((day) => day.slice(0, 7));
}

const clock = (minutes: number) => {
  const at = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`;
};
const minutesOf = (time: string) => Number(time.split(':')[0]) * 60 + Number(time.split(':')[1]);

function times(told: Told, text: string): string[] {
  const found: string[] = [];
  const said = [...text.matchAll(TIMES)].map(([time]) => minutesOf(time));
  if (said.length > 1) {
    const [low, high] = [Math.min(...said), Math.max(...said)];
    found.push(clock((low + high) / 2), clock(low), clock(low + 60), clock(high));
  } else if (said.length) found.push(clock(said[0]! + 60), clock(said[0]! - 60), clock(said[0]!));
  for (const other of told.others.filter((item) => item.space === 'time')) {
    found.push(...(EARLIER.test(text) ? [-60, -30] : [60, 120, 30]).map((step) => clock(minutesOf(other.value) + step)));
  }
  return [...found, '10:30', '08:00', '14:00', '19:00', '07:00', '16:00', '23:00', '00:30'];
}

// Numbers that the message, the source or the form give a range or a figure for.
function amounts(told: Told, text: string): string[] {
  const found: number[] = [];
  const written: string[] = [];
  const bare = text.replace(LENGTH, ' ');
  const said = numbersIn(bare);
  const figures = told.around.flatMap((line) => (/[$€£]|saldo|balance|precio|price|total|valor|cupo|quedan|left|disponib|available/i.test(line) ? numbersIn(line) : []));
  const step = Number(/(?:multiplos? de|multiples? of|steps of|de a|en saltos de)\s*\$?\s*([\d.,]+)/.exec(bare)?.[1]?.replace(/[.,](?=\d{3})/g, '') ?? 0);
  const percent = Number(/(\d+)\s*%/.exec(bare)?.[1] ?? 0);
  if (percent) for (const figure of figures) found.push((figure * percent) / 100, (figure * (percent + 10)) / 100);
  const values = step ? said.filter((value) => value !== step) : said.filter((value) => !percent || value !== percent);
  const under = /maximo|at most|no mas|no more|up to|hasta|cannot exceed|no puede (?:superar|exceder|ser mayor)|menor|less|fewer|only|solo|quedan|left/.test(bare);
  const over = /mayor (?:que|a|de)|greater|more than|mas de|superior|above|over\b/.test(bare);
  if (values.length >= 2) {
    const [low, high] = [Math.min(...values), Math.max(...values)];
    found.push(Math.round((low + high) / 2), low, high, low + 1, high - 1);
  } else if (values.length) {
    const [one] = values as [number];
    found.push(...(under && !over ? [one, one - 1, Math.floor(one / 2), 1] : over ? [one + 1, one * 2, one + 10, one] : [one, one + 1, one * 2, one - 1]));
  }
  for (const other of told.others.filter((item) => item.space === 'number' || /^\d+$/.test(item.value))) {
    const value = Number(other.value);
    if (!Number.isFinite(value)) continue;
    if (EARLIER.test(bare)) found.push(value, value - 1, Math.floor(value / 2));
    else if (LATER.test(bare)) found.push(value + 1, value * 2, value + 10);
  }
  if (step) {
    const low = values.length ? Math.min(...values) : step;
    const first = Math.ceil(low / step) * step || step;
    found.unshift(first, first + step, step * 2);
  }
  for (const figure of figures) found.push(figure, Math.floor(figure / 2), Math.floor(figure / 10), figure - 1);
  if (/decimal/.test(bare)) {
    const whole = Math.floor(found[0] ?? 1);
    const comma = /coma|comma/.test(bare);
    written.push(...[`${whole}.5`, `${whole}.50`, `${whole},50`].sort((a) => (comma === a.includes(',') ? -1 : 1)), '1.70', '10,50', '3.5');
  }
  if (/entero|whole/.test(bare)) written.push('1', '0', '2');
  return [...written, ...found.filter((value) => Number.isFinite(value) && value >= 0).map(String)];
}

const NUMBERS_TO_TRY = [1, 5, 10, 18, 30, 3, 50, 100, 2000, 0, 25, 12, 60, 500, 1000, 3.5, 37, 2020, 2015, 10000, 50000, 100000, 200000, 500000, 1000000, 2000000, 5000000, 100000000].map(String);
const TEXTS = [
  'Alex Doe', 'Calle 10 # 5-20', SENTENCE, 'Alexander', 'alexdoe', 'ABC123', digits(10), digits(8), digits(6), digits(10, '3'), digits(11), digits(9), digits(5), digits(4),
  digits(7), digits(12), 'AB123456', 'ABC-123', 'ABC12D', 'AB', 'Abcdefgh1!', 'alex.doe@example.com', 'alex.doe', '+57 3001234567', 'https://example.com', 'example.com',
  'ABC', 'abc-def', '1', '10', '123-45-6789', '900123456-7', digits(8) + 'Z', '10:30', '1.70',
];
const EMAILS = ['alex.doe@example.com', 'alex.doe@empresa.com', 'alex.doe@uni.edu.co', 'alex@example.co', 'a.doe@mail.example.org'];
const PHONES = [digits(10, '3'), '5550100123', digits(7), '+57 3001234567', digits(10)];
const PASSWORDS = ['Abcdefgh1!', 'Example-passw0rd', '1234', '123456', 'Abcdefgh1234!@#$'];

function texts(told: Told, text: string, original: string[]): string[] {
  const found: string[] = [];
  if (SAME.test(text)) {
    found.push(...told.others.filter((other) => other.type === told.type).map((other) => other.value));
    found.push(...told.others.map((other) => other.value));
  }
  for (const line of original) found.push(...shown(line));
  found.push(...composed(text, original.join(' ')));
  for (const line of original) found.push(...byLength(plain(line)));
  if (/nombre y apellido|first and last|full name|nombre completo/.test(text)) found.push('Alex Doe');
  if (/minusculas?|lowercase/.test(text) && !/mayusculas?|upper|capital/.test(text)) found.push('alexdoe', 'alex-doe', 'alex.doe', 'abcdef');
  if (/solo letras|only letters|letters only/.test(text)) found.push('Alexander', 'alexander');
  if (/sin espacios|no spaces/.test(text)) found.push('abc123', 'Abcdefg1');
  if (/mayusculas?|upper ?case|capital|simbolo|symbol|especial|special/.test(text)) found.push(...PASSWORDS, letters(8), letters(3), letters(2));
  if (/https?:/.test(text)) found.push('https://example.com');
  if (/\bemail|correo|e-mail/.test(text)) found.push(...EMAILS);
  return found;
}

const unique = (values: string[]) => [...new Set(values)];

export function candidates(told: Told): string[] {
  const rules = told.rules;
  // What the source says to whoever fails its checks says what they are, as the screen would.
  const messages = unique([...told.said, ...rules.flatMap((rule) => rule.messages)]);
  const original = unique([...messages, told.about]).filter(Boolean);
  const numbers = unique(rules.flatMap((rule) => [...rule.numbers.map(String), ...rule.lengths.map((length) => `${length} characters`)]));
  const text = plain([...original, ...numbers].join(' \n '));
  const written = rules.flatMap((rule) => [
    ...rule.patterns.flatMap(({ source, flags }) => matching(source, flags)),
    ...rule.texts.flatMap((value) => [value, ...[4, 5, 6].map((length) => value + digits(length)), `alex.doe${value}`]),
    ...rule.formats.flatMap((format) => (format === 'email' ? EMAILS : format === 'url' ? ['https://example.com'] : format === 'uuid' ? ['123e4567-e89b-12d3-a456-426614174000'] : [])),
  ]);
  let found: string[];
  if (told.space === 'date') {
    found = [...dates(told, text), nextWeek(), ...[-10, 1, 40, 7, 0, 200, 120, -400].map(dayFrom), yearsAgo(30), yearsAgo(20), yearsAgo(5), yearsAgo(65), dayFrom(3), dayFrom(-1200)];
  } else if (told.space === 'month') found = months(told, text);
  else if (told.space === 'time') found = times(told, text);
  else if (told.space === 'number') {
    const bounds = rules.flatMap((rule) => rule.numbers).flatMap((value) => [value, value + 1, value - 1]);
    found = [...amounts(told, text), ...bounds.map(String), ...NUMBERS_TO_TRY];
  } else {
    const usual = told.type === 'email' ? EMAILS : told.type === 'tel' ? PHONES : told.type === 'password' ? PASSWORDS : [];
    const lengths = rules.flatMap((rule) => rule.lengths).flatMap((length) => [length, length + 1]);
    const sized = lengths.filter((length) => length > 0 && length <= 500).flatMap((length) => [digits(length), phrase(length), letters(length)]);
    const spoken = texts(told, text, original);
    // A few figures where the field says it takes them.
    const figures = told.digits || numbersIn(text).length ? amounts(told, text) : [];
    const ordered = told.digits ? [...spoken.filter((value) => /^[\d.,+ -]+$/.test(value)), ...figures, ...spoken] : [...spoken, ...figures];
    found = [...written, ...ordered, ...usual, ...sized, ...(told.digits ? [digits(10), digits(8), digits(6), digits(4), ...NUMBERS_TO_TRY] : []), ...TEXTS];
    // A pattern written for this field settles what it can be.
    const patterns = rules.flatMap((rule) => rule.patterns.map(({ source, flags }) => tester(source, flags))).filter((test) => test !== undefined);
    if (patterns.length) {
      const passing = found.filter((value) => patterns.every((test) => test.test(value)));
      found = [...passing, ...found.filter((value) => !passing.includes(value))];
    }
  }
  // Patterns checked of names that no field has may still be this one's.
  if (told.space === 'text') found.push(...told.loose.flatMap((rule) => rule.patterns.flatMap(({ source, flags }) => matching(source, flags).slice(0, 2))).slice(0, 40));
  return unique(found).filter((value) => value !== '' || told.space !== 'text');
}

function tester(source: string, flags: string): RegExp | undefined {
  try {
    return new RegExp(source, flags.replace(/[gy]/g, ''));
  } catch {
    return undefined;
  }
}
