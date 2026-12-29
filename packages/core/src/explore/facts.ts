// What a refusal says a value has to be, kept for the field while it is tried again: a value that
// does not meet all that has been said of it so far is not worth sending.
import { plain } from './ladder.ts';

export interface Facts {
  // A number must be a multiple of this.
  multiple?: number;
  // A number must be at least this.
  least?: number;
  // A text must start with this.
  start?: string;
}

const NUMBER = '(\\d+(?:[.,]\\d+)?)';
const MULTIPLE = new RegExp(`(?:multiplos?|multiples?) (?:of|de) ${NUMBER}`);
const STARTS = /(?:(?:must |should )?(?:starts?|begins?) with|(?:empiezan?|comienzan?|inician?) (?:por|con)) ["'“]?([a-z0-9+-]{1,8}?)["'”]?(?=[.,;)]?(?:\s|$))/;
// What is asked for and what there is, as in "the minimum is 150, this comes to 20".
const ASKED = new RegExp(`(?:minim[a-z]*|at least|al menos|como minimo)\\D{0,30}?${NUMBER}`);
const HELD = new RegExp(`(?:\\bnow\\b|currently|\\bahora\\b|actual[a-z]*|\\bsuma\\b|\\btotals?\\b|comes to)\\D{0,20}?${NUMBER}`);

const number = (text: string) => Number(text.replace(',', '.'));

// Adds what these lines say to what is known of a field holding this value.
export function learn(facts: Facts, said: string[], value: string | undefined): Facts {
  const found = { ...facts };
  for (const line of said.map(plain)) {
    const multiple = MULTIPLE.exec(line)?.[1];
    if (multiple && number(multiple) > 0) found.multiple = number(multiple);
    const start = STARTS.exec(line)?.[1];
    if (start) found.start = start.toUpperCase();
    const [asked, held] = [ASKED.exec(line)?.[1], HELD.exec(line)?.[1]];
    const current = Number(value);
    // What there is grows with the value: it is scaled to what is asked for.
    if (asked && held && current > 0 && number(held) > 0 && number(asked) > number(held)) {
      found.least = Math.max(found.least ?? 0, Math.ceil((current * number(asked)) / number(held)));
    }
  }
  return found;
}

export const meets = ({ multiple, least, start }: Facts, value: string) =>
  (multiple === undefined || (Number(value) > 0 && Number(value) % multiple === 0)) &&
  (least === undefined || Number(value) >= least) &&
  (start === undefined || value.toUpperCase().startsWith(start));

// Values that meet what is known, made from those on hand, those first.
export function meeting(facts: Facts, values: string[]): string[] {
  const made = [...values];
  const { multiple, least, start } = facts;
  if (multiple !== undefined || least !== undefined) {
    const step = multiple ?? 1;
    const from = Math.max(1, Math.ceil((least ?? step) / step));
    made.unshift(...[from, from + 1, from * 2, from * 4, from * 10].map((times) => String(times * step)));
  }
  if (start !== undefined) made.push(...values.map((value) => start + value.slice(start.length)));
  return [...new Set(made.filter((value) => meets(facts, value)))];
}
