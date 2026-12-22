// When two sightings are the same control, and what it is called in the map.
import { normalise } from '../kinds.ts';
import type { Seen } from './in-page.ts';

// Numbers and long identifiers in an address name a record, not another screen.
export const screenPath = (path: string) => path.replace(/\/(\d+|[0-9a-f]{8}-[0-9a-f-]{27,}|[0-9a-f]{24,})(?=\/|$)/gi, '/:id');

export function keyOf(path: string, control: Pick<Seen, 'kind' | 'name' | 'layer' | 'group' | 'locator' | 'message'>): string {
  // The same message is one control, whether it stayed on the page or only flashed by.
  if (control.message) return JSON.stringify([screenPath(path), 'message', normalise(control.name ?? '')]);
  const identity = control.group ? `group ${control.group}` : control.name ? `name ${normalise(control.name)}` : `at ${control.locator}`;
  return JSON.stringify([screenPath(path), control.layer, control.kind, identity]);
}

export const slug = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');

// The words every sample starts with, for controls named after the item they act on.
export function commonStart(samples: string[]): string {
  const words = samples.map((sample) => sample.split(/\s+/));
  const shared: string[] = [];
  for (const [index, word] of (words[0] ?? []).entries()) {
    if (!words.every((other) => other[index] === word)) break;
    shared.push(word);
  }
  return shared.join(' ');
}

export function unique(wanted: string, taken: Set<string>): string {
  let id = wanted;
  for (let number = 2; taken.has(id); number++) id = `${wanted}-${number}`;
  taken.add(id);
  return id;
}
