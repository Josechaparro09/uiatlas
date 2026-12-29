// What is known of the record a detail screen shows: its part of the address, and what the row that
// stands for it says. The dialogs of the screen and the links to itself are the same for every record.
import { normalise } from '../kinds.ts';
import { routeOf } from './identity.ts';
import type { Seen } from './in-page.ts';

export interface RecordFacts {
  // The parts of the address that name the record.
  ids: string[];
  // What its row says, by where in the row each text is.
  tags: Map<string, string>;
}

export class Records {
  private rows = new Map<string, Map<string, string>>();
  // What an address was first read with stays, so that a control keeps its key.
  private told = new Map<string, RecordFacts>();

  add(path: string, tags: { at: string; text: string; button?: boolean }[]) {
    const known = this.rows.get(path) ?? new Map<string, string>();
    for (const { at, text, button } of tags) if (!button && text.length >= 3 && !known.has(text)) known.set(text, at);
    this.rows.set(path, known);
  }

  // The first link of a row leads to what the row is about. Whether that is a record may only be
  // known later, when the app's addresses are.
  learn(controls: Pick<Seen, 'row' | 'href'>[]) {
    const rows = new Set<number>();
    for (const { row, href } of controls) {
      if (!row || !href || rows.has(row.id)) continue;
      rows.add(row.id);
      this.add(routeOf(href), row.tags);
    }
  }

  of(path: string, shape: (path: string) => string): RecordFacts | undefined {
    const known = this.told.get(path);
    if (known) return known;
    const pattern = shape(path).split('/');
    const ids = path.split('/').filter((_, at) => pattern[at] === ':id');
    if (!ids.length) return undefined;
    const tags = this.rows.get(path);
    if (!tags) return { ids, tags: new Map() };
    const facts = { ids, tags: new Map(tags) };
    this.told.set(path, facts);
    return facts;
  }
}

// Which of the record's own names a control carries, when it carries one.
export function ownName(facts: RecordFacts, name: string | null): string | undefined {
  if (name === null) return undefined;
  const said = normalise(name);
  if (facts.ids.some((id) => normalise(id) === said)) return 'own';
  // A cell may say more than the name, as in "Alder House, unit 4B".
  for (const [text, at] of facts.tags) if (text.split(/[,·|]/).some((part) => normalise(part) === said)) return `at ${at}`;
  return undefined;
}

// The texts that may stand in the name of a dialog: the address, and what the row says that is more
// than a word.
export const namesOf = (facts: RecordFacts) => [...facts.ids, ...[...facts.tags.keys()].filter((text) => /[\d\s]/.test(text))];
