// Values that a regular expression takes, made from the expression itself. What is generated is
// always checked against it, so what cannot be followed, such as a lookahead, costs only a miss.

type Node =
  | { type: 'set'; chars: string }
  | { type: 'seq'; items: Node[] }
  | { type: 'alt'; options: Node[] }
  | { type: 'repeat'; item: Node; min: number; max: number }
  | { type: 'empty' };

const DIGITS = '1234567890';
const LOWER = 'abcdefghijklmnopqrstuvwxyz';
const UPPER = LOWER.toUpperCase();
const SYMBOLS = '!@#$%&*-_.';
const ANY = `A${DIGITS[0]}a!${UPPER}${DIGITS}${LOWER}`;
const PRINTABLE = `${LOWER}${UPPER}${DIGITS}${SYMBOLS} /:+,()`;

const except = (chars: string) => [...PRINTABLE].filter((char) => !chars.includes(char)).join('');
const SHORT: Record<string, string> = {
  d: DIGITS,
  w: `${LOWER}${UPPER}${DIGITS}_`,
  s: ' ',
  D: except(DIGITS),
  W: '-.@ #',
  S: except(' '),
};

function parse(source: string): Node {
  let at = 0;
  const escaped = (inClass: boolean): string => {
    const char = source[at++] ?? '';
    if (SHORT[char]) return SHORT[char];
    if (char === 'b' || char === 'B') return inClass ? '' : '';
    if (char === 'n') return '\n';
    if (char === 't') return '\t';
    if (char === 'u' || char === 'x') {
      const code = /^(\{[0-9a-f]+\}|[0-9a-f]{2,4})/i.exec(source.slice(at))?.[0] ?? '';
      at += code.length;
      return String.fromCodePoint(parseInt(code.replace(/[{}]/g, ''), 16) || 97);
    }
    // A class by its Unicode property: letters, mostly.
    if ((char === 'p' || char === 'P') && source[at] === '{') {
      const end = source.indexOf('}', at);
      const name = source.slice(at + 1, end);
      at = end + 1;
      return /^N|digit/i.test(name) ? DIGITS : /Lu|Upper/.test(name) ? UPPER : `${LOWER}${UPPER}`;
    }
    return char;
  };
  const set = (): Node => {
    const negated = source[at] === '^';
    if (negated) at++;
    let chars = '';
    while (at < source.length && source[at] !== ']') {
      const first = source[at] === '\\' ? (at++, escaped(true)) : source[at++]!;
      if (source[at] === '-' && source[at + 1] !== ']' && first.length === 1) {
        at++;
        const last = source[at] === '\\' ? (at++, escaped(true)) : source[at++]!;
        for (let code = first.charCodeAt(0); code <= last.charCodeAt(0) && chars.length < 200; code++) chars += String.fromCharCode(code);
      } else chars += first;
    }
    at++;
    return { type: 'set', chars: negated ? except(chars) : chars };
  };
  const alternatives = (): Node => {
    const options = [sequence()];
    while (source[at] === '|') {
      at++;
      options.push(sequence());
    }
    return options.length > 1 ? { type: 'alt', options } : options[0]!;
  };
  const sequence = (): Node => {
    const items: Node[] = [];
    while (at < source.length && source[at] !== '|' && source[at] !== ')') {
      let item = atom();
      const counted = /^\{(\d+)(,(\d*))?\}/.exec(source.slice(at));
      if (source[at] === '*' || source[at] === '+' || source[at] === '?' || counted) {
        const min = counted ? Number(counted[1]) : source[at] === '+' ? 1 : 0;
        const max = counted ? (counted[2] === undefined ? min : counted[3] ? Number(counted[3]) : min + 20) : source[at] === '?' ? 1 : min + 20;
        at += counted ? counted[0].length : 1;
        if (source[at] === '?') at++;
        item = { type: 'repeat', item, min: Math.min(min, 300), max: Math.min(max, 300) };
      }
      items.push(item);
    }
    return { type: 'seq', items };
  };
  const atom = (): Node => {
    const char = source[at++]!;
    if (char === '^' || char === '$') return { type: 'empty' };
    if (char === '.') return { type: 'set', chars: ANY };
    if (char === '[') return set();
    if (char === '\\') {
      const chars = escaped(false);
      return chars ? { type: 'set', chars } : { type: 'empty' };
    }
    if (char !== '(') return { type: 'set', chars: char };
    const look = /^\?(<?[=!])/.exec(source.slice(at));
    if (look) at += look[0].length;
    else at += /^\?(:|<[^>]+>)/.exec(source.slice(at))?.[0].length ?? 0;
    const inner = alternatives();
    at++;
    return look ? { type: 'empty' } : inner;
  };
  return alternatives();
}

// How the choices of one value are made: how often each repeats, and which character of a set.
interface Way {
  count: (min: number, max: number) => number;
  pick: (chars: string, at: number) => string;
  branch: number;
}

function make(node: Node, way: Way, out: string[]) {
  if (node.type === 'set') out.push(way.pick(node.chars, out.length));
  else if (node.type === 'seq') for (const item of node.items) make(item, way, out);
  else if (node.type === 'alt') make(node.options[way.branch % node.options.length]!, way, out);
  else if (node.type === 'repeat') {
    for (let left = way.count(node.min, node.max); left > 0 && out.length < 400; left--) make(node.item, way, out);
  }
}

// Digits in the order of an identity number, letters that change, so that each kind of character a
// lookahead may ask for shows up.
const varied = (chars: string, at: number) => chars[at % chars.length]!;
const WAYS: Omit<Way, 'branch'>[] = [
  { count: (min) => min, pick: varied },
  { count: (min, max) => Math.min(max, Math.max(min, 1)), pick: varied },
  { count: (min, max) => Math.min(max, Math.max(min, 8)), pick: varied },
  { count: (min, max) => Math.min(max, Math.max(min, 3)), pick: (chars) => chars[0]! },
  { count: (min, max) => Math.min(max, min + 2), pick: (chars, at) => chars[(at * 7 + 3) % chars.length]! },
  { count: (min, max) => max, pick: varied },
];
// What the lookaheads of passwords ask for, tried as they stand where the parts alone do not do.
const MIXED = ['Abcdef1!', 'Abcdefgh12!@', 'aB3#'.repeat(5)];

export function matching(source: string, flags = ''): string[] {
  let tested: RegExp;
  try {
    tested = new RegExp(source, flags.replace(/[gy]/g, ''));
  } catch {
    return [];
  }
  const tree = parse(source);
  const found = new Set<string>();
  for (let branch = 0; branch < 4; branch++) {
    for (const way of WAYS) {
      const out: string[] = [];
      make(tree, { ...way, branch }, out);
      const value = out.join('');
      if (value && tested.test(value)) found.add(value);
    }
  }
  for (const value of MIXED) if (tested.test(value)) found.add(value);
  return [...found].filter((value) => value.length <= 300).slice(0, 8);
}
