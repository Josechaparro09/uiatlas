// Applies what notes.json says on top of what was found, and says which entries do not fit.
import type { ExploredControl } from '../explore/index.ts';
import { normalise } from '../kinds.ts';
import type { Notes } from '../schema.ts';
import { positionAt, sources, type Path } from '../source.ts';
import type { CodeEntry, Coverage } from './index.ts';

export interface Applied {
  // The id a control is known by once renamed.
  id: (id: string) => string;
  // Renames ids written inside a sentence.
  text: (text: string) => string;
  description: (id: string) => string | undefined;
  problems: string[];
}

export function explains(note: Notes['unreached'][number], item: CodeEntry): boolean {
  const same = (a: string | null, b: string | null) => (a === null || b === null ? a === b : normalise(a) === normalise(b));
  return (
    item.file === note.file &&
    item.kind === note.kind &&
    same(item.name, note.name) &&
    (note.nameExpression === undefined || item.nameExpression === note.nameExpression)
  );
}

export function applyNotes(notes: Notes | undefined, controls: ExploredControl[], unreached: Coverage['unreached']): Applied {
  const found: { line: number; column: number; message: string; file: string }[] = [];
  const problem = (path: Path, message: string) => {
    const source = sources.get(notes!);
    found.push({ file: source?.file ?? 'notes.json', ...(source ? positionAt(source.root, path) : { line: 1, column: 1 }), message });
  };
  const known = new Map(controls.map((control) => [control.id, control]));
  const renames = new Map<string, string>();
  const descriptions = new Map<string, string>();

  for (const [id, note] of Object.entries(notes?.controls ?? {})) {
    const control = known.get(id);
    if (!control) {
      problem(['controls', id], `"${id}" matches no control. Remove it or use an id from the screens.`);
      continue;
    }
    if (note.description) descriptions.set(id, note.description);
    if (!note.id || note.id === id) continue;
    if (control.guide) problem(['controls', id, 'id'], `"${id}" comes from data-guide in the app, so it is not renamed. Change it there.`);
    else renames.set(id, note.id);
  }

  // Refusing one rename can make another collide, so look again until none does.
  for (let changed = true; changed; ) {
    changed = false;
    for (const [id, wanted] of renames) {
      if (![...known.keys()].some((other) => other !== id && (renames.get(other) ?? other) === wanted)) continue;
      problem(['controls', id, 'id'], `"${id}" cannot be renamed to "${wanted}": another control has that id.`);
      renames.delete(id);
      changed = true;
    }
  }

  notes?.unreached.forEach((note, index) => {
    const matching = unreached.filter((item) => explains(note, item));
    for (const item of matching) item.note = note.reason;
    if (matching.length) return;
    const named = note.name !== null ? `named "${note.name}"` : note.nameExpression ? `named {${note.nameExpression}}` : 'without a name';
    problem(['unreached', index], `No unreached control is a ${note.kind} ${named} in ${note.file}. Remove the entry or fix it.`);
  });

  const id = (old: string) => renames.get(old) ?? old;
  return {
    id,
    text: (text) => text.replace(/[a-z0-9]+(?:[.-][a-z0-9]+)*/g, (word) => id(word)),
    description: (old) => descriptions.get(old),
    problems: found.sort((a, b) => a.line - b.line || a.column - b.column).map((p) => `${p.file}:${p.line}:${p.column} ${p.message}`),
  };
}
