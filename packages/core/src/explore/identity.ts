// When two sightings are the same control, and what it is called in the map.
import { normalise } from '../kinds.ts';
import { isId } from '../schema.ts';
import type { Seen } from './in-page.ts';

// Numbers and long identifiers in an address name a record, not another screen.
// The address of a screen without what follows "?". Some routers keep it after a "#", as in "/#/orders".
export const routeOf = (address: string | URL) => {
  const { pathname, hash } = new URL(address);
  return /^#!?\//.test(hash) ? pathname + hash.replace(/\?.*$/, '') : pathname;
};

export const screenPath = (path: string) => path.replace(/\/(\d+|[0-9a-f]{8}-[0-9a-f-]{27,}|[0-9a-f]{24,})(?=\/|$)/gi, '/:id');

// The id the app gives an element with data-guide, when it can be used as one.
export const guideOf = (control: Pick<Seen, 'guide'>) => (control.guide !== null && isId(control.guide) ? control.guide : undefined);

// Two different controls with one data-guide cannot be told apart. Repeated rows are one control.
export function guideProblems(screen: string, controls: Seen[]): string[] {
  const problems: string[] = [];
  for (const [guide, marked] of Map.groupBy(controls.filter((c) => c.guide !== null), (c) => c.guide!)) {
    if (!isId(guide)) {
      problems.push(`On ${screen}, data-guide="${guide}" is not a valid id. Use lowercase words separated by dots or hyphens.`);
    } else if (new Set(marked.map((c) => c.group ?? c.locator)).size > 1) {
      const kinds = [...new Set(marked.map((c) => (c.name ? `${c.kind} "${c.name}"` : c.kind)))].join(', ');
      problems.push(`On ${screen}, different controls share data-guide="${guide}" (${kinds}). Give each its own value.`);
    }
  }
  return problems;
}

// Controls of the layout are the same on every screen, and so is what they open.
export const isLayout = (key: string) => key.startsWith('["layout"');

// The key of the layout control that opened the dialog or menu a control sits in.
export const openerOf = (key: string): string | undefined => {
  const [kind, layer, opener] = JSON.parse(key) as string[];
  return kind === 'layout' && layer === 'layer' ? opener : undefined;
};

export function keyOf(
  path: string,
  control: Pick<Seen, 'kind' | 'name' | 'layer' | 'group' | 'locator' | 'anchor' | 'message' | 'guide' | 'area' | 'account' | 'href' | 'wording' | 'worded'>,
  // The key of the control that was just clicked, which may have opened this one.
  opener?: string,
  // Which screen an address shows.
  shape: (path: string) => string = screenPath,
  // Which of the names of the record on the screen a link carries.
  record?: string,
): string {
  // The app says which control this is, on whatever screen it shows.
  const guide = guideOf(control);
  if (guide) return JSON.stringify(['data-guide', guide]);
  // The same message is one control, whether it stayed on the page or only flashed by.
  if (control.message) return JSON.stringify([shape(path), 'message', normalise(control.name ?? '')]);
  // A link that says what the record is differs on each record only in what it says.
  if (record !== undefined) return JSON.stringify([shape(path), 'record', control.kind, record]);
  // The buttons that turn a calendar's pages also say which page is shown, as in
  // "Previous month, November 2026": they are the same buttons on every one.
  const named = control.name?.replace(/^(.*\b(?:month|year|mes|año)\b.*?)[,:]\s*\p{L}+(?: de)? (?:19|20)\d\d$/iu, '$1');
  // A day says its own date, which tells nothing about what the button does.
  const worded = control.worded && !/^\d{1,2}\b.*\b(?:19|20)\d\d$/u.test(control.name ?? '');
  const identity = control.group ? `group ${control.group}${worded ? ` ${control.wording}` : ''}` : named ? `name ${normalise(named)}` : `at ${control.anchor ?? control.locator}`;
  if (control.area !== null) {
    // An account menu is named after whoever is signed in, so its place says which control it is.
    const who = control.account ? 'account' : identity;
    const target = control.href ? shape(routeOf(control.href)) : '';
    return JSON.stringify(['layout', control.area, control.kind, who, target]);
  }
  if (control.layer !== null && opener !== undefined && isLayout(opener)) {
    return JSON.stringify(['layout', 'layer', opener, control.kind, identity]);
  }
  return JSON.stringify([shape(path), control.layer, control.kind, identity]);
}

export const isRecordLink = (key: string) => (JSON.parse(key) as string[])[1] === 'record';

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
