// Remembers where a parsed map file came from, so later checks can point at the exact spot.
import type { JsonNode, Position } from './json-reader.ts';

export type Path = readonly (string | number)[];

export interface Problem {
  file: string;
  path: string;
  line: number;
  column: number;
  message: string;
  // Worth saying, but no reason to refuse the file.
  warning?: boolean;
}

export const sources = new WeakMap<object, { file: string; root: JsonNode }>();

export function formatPath(path: Path): string {
  return path.reduce<string>((text, part) => {
    if (typeof part === 'number') return `${text}[${part}]`;
    return text ? `${text}.${part}` : part;
  }, '');
}

// The position of the value at `path`, or of the closest object that should contain it.
export function positionAt(root: JsonNode, path: Path): Position {
  let node = root;
  for (const part of path) {
    const next = typeof part === 'number' ? node.items?.[part] : node.members?.get(part)?.node;
    if (!next) break;
    node = next;
  }
  return node.at;
}
