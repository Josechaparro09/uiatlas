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

export function normalise(name: string): string {
  return name.replace(/\s+/g, ' ').trim().toLowerCase();
}
