// A small JSON reader that remembers where every value and key starts.

export interface Position {
  line: number;
  column: number;
}

export interface JsonNode {
  value: unknown;
  at: Position;
  members?: Map<string, { keyAt: Position; node: JsonNode }>;
  items?: JsonNode[];
}

export interface DuplicateKey {
  path: (string | number)[];
  at: Position;
}

export type ReadResult =
  | { ok: true; root: JsonNode; duplicates: DuplicateKey[] }
  | { ok: false; at: Position; reason: string };

const ESCAPES: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

class SyntaxProblem extends Error {
  readonly offset: number;

  constructor(reason: string, offset: number) {
    super(reason);
    this.offset = offset;
  }
}

export function readJson(input: string): ReadResult {
  // Editors on Windows may save a byte order mark, which is not part of the content.
  const text = input.startsWith('\uFEFF') ? input.slice(1) : input;
  const lineStarts = [0];
  for (const match of text.matchAll(/\r\n|\r|\n/g)) lineStarts.push(match.index + match[0].length);

  const positionOf = (offset: number): Position => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (lineStarts[middle]! <= offset) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: offset - lineStarts[low]! + 1 };
  };

  const duplicates: DuplicateKey[] = [];
  let offset = 0;

  const fail = (reason: string, at = offset): never => {
    throw new SyntaxProblem(reason, at);
  };
  const skipSpace = () => {
    while (' \t\r\n'.includes(text[offset] ?? 'x')) offset++;
  };
  const take = (char: string) => {
    skipSpace();
    if (text[offset] !== char) return false;
    offset++;
    return true;
  };

  function readString(): string {
    const start = offset;
    let result = '';
    offset++;
    for (;;) {
      const char = text[offset];
      if (char === undefined || char === '\n' || char === '\r') fail('this text is missing its closing quote', start);
      if (char === '"') break;
      if (char! < ' ') fail('this text contains a tab or control character; write it as \\t or similar');
      if (char !== '\\') {
        result += char;
        offset++;
        continue;
      }
      const escape = text[offset + 1] ?? '';
      const hex = text.slice(offset + 2, offset + 6);
      if (escape === 'u' && /^[0-9a-fA-F]{4}$/.test(hex)) {
        result += String.fromCharCode(Number.parseInt(hex, 16));
        offset += 6;
      } else if (Object.hasOwn(ESCAPES, escape)) {
        result += ESCAPES[escape];
        offset += 2;
      } else {
        fail('this backslash sequence is not allowed');
      }
    }
    offset++;
    return result;
  }

  function readList(close: string, readEntry: () => void) {
    offset++;
    if (take(close)) return;
    do readEntry();
    while (take(','));
    if (!take(close)) fail(`expected "," or "${close}"`);
  }

  function readValue(path: (string | number)[]): JsonNode {
    skipSpace();
    const at = positionOf(offset);
    const char = text[offset];

    if (char === '{') {
      const members: NonNullable<JsonNode['members']> = new Map();
      readList('}', () => {
        skipSpace();
        if (text[offset] !== '"') fail('expected a key in double quotes');
        const keyAt = positionOf(offset);
        const key = readString();
        if (!take(':')) fail('expected ":" after the key');
        if (members.has(key)) duplicates.push({ path: [...path, key], at: keyAt });
        members.set(key, { keyAt, node: readValue([...path, key]) });
      });
      const value = Object.fromEntries([...members].map(([key, member]) => [key, member.node.value]));
      return { at, members, value };
    }

    if (char === '[') {
      const items: JsonNode[] = [];
      readList(']', () => items.push(readValue([...path, items.length])));
      return { at, items, value: items.map((item) => item.value) };
    }

    if (char === '"') return { at, value: readString() };

    for (const [word, value] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(word, offset)) {
        offset += word.length;
        return { at, value };
      }
    }

    NUMBER.lastIndex = offset;
    const number = NUMBER.exec(text);
    if (!number) fail('expected a value');
    offset = NUMBER.lastIndex;
    return { at, value: Number(number![0]) };
  }

  try {
    const root = readValue([]);
    skipSpace();
    if (offset < text.length) fail('expected the file to end here');
    return { ok: true, root, duplicates };
  } catch (error) {
    if (!(error instanceof SyntaxProblem)) throw error;
    return { ok: false, at: positionOf(error.offset), reason: error.message };
  }
}
