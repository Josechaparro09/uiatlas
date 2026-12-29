// What counts as a control. Shared by the scanner and the explorer so both sides name kinds alike.
import type { Control } from './schema.ts';

export type Kind = Control['kind'];

export const ROLE_KINDS: Record<string, Kind> = {
  button: 'button',
  link: 'link',
  textbox: 'textbox',
  searchbox: 'textbox',
  spinbutton: 'textbox',
  checkbox: 'checkbox',
  switch: 'checkbox',
  combobox: 'combobox',
  listbox: 'combobox',
  menuitem: 'menuitem',
  menuitemcheckbox: 'menuitem',
  menuitemradio: 'menuitem',
  tab: 'other',
  radio: 'other',
  option: 'other',
  slider: 'other',
  status: 'other',
  alert: 'other',
};

export const INPUT_KINDS: Record<string, Kind | null> = {
  hidden: null,
  checkbox: 'checkbox',
  button: 'button',
  submit: 'button',
  reset: 'button',
  image: 'button',
  date: 'date',
  'datetime-local': 'date',
  month: 'date',
  week: 'date',
  time: 'date',
  radio: 'other',
  range: 'other',
  color: 'other',
  file: 'other',
};

export const TAG_KINDS: Record<string, Kind> = {
  button: 'button',
  summary: 'button',
  select: 'combobox',
  textarea: 'textbox',
};

// The ways a text may hold another, as regular expressions, best first: as a whole word, or as a
// part that is not cut out of a longer number.
export function holding(wanted: string): string[] {
  const text = normalise(wanted);
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const edged = (kind: string) => {
    const within = new RegExp(kind, 'u');
    const before = within.test(text.at(0) ?? '') ? `(?<!${kind})` : '';
    const after = within.test(text.at(-1) ?? '') ? `(?!${kind})` : '';
    return `${before}${escaped}${after}`;
  };
  return [edged('[\\p{L}\\p{N}]'), edged('\\p{N}')];
}

export function normalise(name: string): string {
  // Arrows show the state of a sort or a list, and are not part of what a control is called.
  const bare = name.replace(/[↑↓▲▼▴▾⇅↕]+/g, ' ');
  return (bare.trim() ? bare : name).replace(/\s+/g, ' ').trim().toLowerCase();
}
