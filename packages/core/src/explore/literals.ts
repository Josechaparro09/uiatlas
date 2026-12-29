// The texts the source uses as values: compared with, listed in a union or a list of constants. A
// column whose cells are such values says the state of its rows.
import { readFile } from 'node:fs/promises';
import type { Project } from '../config.ts';
import { collectFiles } from '../scan/files.ts';

// As a page would word it: "awaiting_approval" is shown as "Awaiting approval".
export const asShown = (value: string) => value.replace(/[_-]+/g, ' ').trim().toLowerCase();

const TEXT = String.raw`(['"])((?:(?!\1)[^\n\\]){1,40})\1`;
const COMPARED = [new RegExp(`(?:[=!]==?|\\bcase|\\|)\\s*${TEXT}`, 'g'), new RegExp(`${TEXT}\\s*(?:[=!]==?|\\|(?!\\|))`, 'g')];
const LIST = /\[\s*(?:(?:'[^'\n]*'|"[^"\n]*")\s*,?\s*){2,}\]/g;

export async function literalsOf(project: Project): Promise<Set<string>> {
  const { scripts } = await collectFiles(project.dir, project.source);
  const found = new Set<string>();
  for (const file of scripts) {
    const code = await readFile(file, 'utf8');
    for (const pattern of COMPARED) for (const match of code.matchAll(pattern)) found.add(asShown(match[2]!));
    for (const [list] of code.matchAll(LIST)) for (const [, , value] of list.matchAll(/(['"])([^'"\n]{1,40})\1/g)) found.add(asShown(value!));
  }
  return found;
}
