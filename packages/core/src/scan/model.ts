// One element model for JSX, markup and createElement calls, so naming and kinds are decided once.
import { INPUT_KINDS, ROLE_KINDS, TAG_KINDS, type Kind } from '../kinds.ts';

// A piece of text: written out, or computed by an expression (with its possible values when known).
export type Part = string | { expr: string; options?: string[] };

export interface Element {
  tag: string;
  attrs: Map<string, Part[]>;
  // The text inside the element, without the text of controls nested in it.
  text: Part[];
  clickable: boolean;
  spread: boolean;
}

export interface Name {
  name: string | null;
  nameExpression?: string;
  namePattern?: string;
  nameOptions?: string[];
}

export const element = (tag: string): Element => ({ tag, attrs: new Map(), text: [], clickable: false, spread: false });

export const HANDLER = /^on-?(click|press|doubleclick|dblclick|mousedown|pointerdown)$/i;

export function literal(parts: Part[] | undefined): string | undefined {
  return parts?.every((part) => typeof part === 'string') ? parts.join('') : undefined;
}

export function nativeKind(el: Element): Kind | null {
  if (literal(el.attrs.get('aria-haspopup')) === 'listbox') return 'combobox';
  const role = literal(el.attrs.get('role'));
  if (role && Object.hasOwn(ROLE_KINDS, role)) return ROLE_KINDS[role]!;
  if (el.tag === 'input') {
    const type = literal(el.attrs.get('type'))?.toLowerCase() ?? 'text';
    return Object.hasOwn(INPUT_KINDS, type) ? INPUT_KINDS[type]! : 'textbox';
  }
  if (el.tag === 'a') return el.attrs.has('href') || el.clickable ? 'link' : null;
  if (Object.hasOwn(TAG_KINDS, el.tag)) return TAG_KINDS[el.tag]!;
  const editable = el.attrs.get('contenteditable') ?? el.attrs.get('contentEditable');
  if (editable && literal(editable) !== 'false') return 'textbox';
  // A handler on a component is its own business; callers decide about those.
  if (el.clickable && /^[a-z]/.test(el.tag) && !['form', 'label', 'body', 'html'].includes(el.tag)) return 'button';
  return null;
}

// Libraries name controls with props of their own, such as "labelText" or "buttonLabel". They are
// told by their shape: what is labelled, then "Label" or "Title". What says something else about a
// control, such as "errorText", "labelTestId" or the state texts "labelA" and "onLabel", is not one.
const FIELD_LABEL = /^((field|input|control|group|select|checkbox|switch|toggle|radio)(label|title)(text)?|(label|title)text)$/i;
const PART_LABEL = /^(((button|link|tab|item|menuitem|icon)(label|title)(text)?|(button|link|item|menuitem)text)|icondescription)$/i;
const SPOKEN_LABEL = /^(accessibility|accessible|a11y)(label|title|name)$/i;
export const isLabelProp = (name: string) => FIELD_LABEL.test(name) || PART_LABEL.test(name) || SPOKEN_LABEL.test(name);

// The text of a button inside a component, as in "okText" or "nextButtonText".
export const isButtonTextProp = (name: string) =>
  /^([a-z]*(button|btn)(text|label)|(ok|okay|cancel|confirm|submit|next|back|previous|finish|save|primary|secondary|action|accept|decline)(text|label))$/i.test(name);

// A property that holds what something on the page is called, such as "labelNext" or "okText".
export const isNameKey = (name: string) =>
  !/error|help|hint|testid|^on[A-Z]|(for|Id)$/i.test(name) && (/^(text|label|title|placeholder|aria-label|ariaLabel|label[A-Z]\w*)$/.test(name) || isLabelProp(name) || isButtonTextProp(name));

// Follows the order in which a browser computes accessible names.
export function nameOf(kind: Kind, el: Element, label: Part[] | undefined): Name {
  const attr = (name: string) => el.attrs.get(name);
  const like = (shape: RegExp) => [...el.attrs].filter(([name]) => shape.test(name)).map(([, parts]) => parts);
  const fromContent = ['button', 'link', 'menuitem', 'other'].includes(kind) && !['input', 'select', 'textarea'].includes(el.tag);
  const type = literal(attr('type'));
  const candidates = [
    attr('aria-label'),
    attr('ariaLabel'),
    ...like(SPOKEN_LABEL),
    label,
    el.tag === 'input' && ['submit', 'button', 'reset'].includes(type ?? '') ? attr('value') : undefined,
    // A component that ticks something is named by what is written inside it.
    fromContent || ((kind === 'checkbox' || kind === 'other') && /^[A-Z]/.test(el.tag) && /[\p{L}\p{N}]/u.test(literal(el.text) ?? 'a')) ? el.text : undefined,
    // Libraries often take what a button or a menu entry says as "text", beside a "label" for more.
    /^[A-Z]/.test(el.tag) && ['button', 'link', 'menuitem', 'checkbox', 'other'].includes(kind) ? attr('text') : undefined,
    attr('alt'),
    // Where both are given, "label" tends to be what the control shows while empty.
    ...like(FIELD_LABEL),
    attr('label'),
    ...like(PART_LABEL),
    attr('title'),
    attr('placeholder'),
  ];
  for (const parts of candidates) {
    const name = parts && describe(parts);
    if (name) return name;
  }
  return { name: null };
}

const collapse = (text: string) => text.replace(/\s+/g, ' ');
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A part that only ever chooses among signs, such as a sort arrow, does not name anything.
const decoration = (part: Part) => typeof part !== 'string' && !!part.options && !part.options.some((option) => /[\p{L}\p{N}]/u.test(option));

export function describe(written: Part[]): Name | undefined {
  const parts = written.filter((part) => !decoration(part));
  const merged = literal(parts);
  if (merged !== undefined) {
    const name = collapse(merged).trim();
    return name ? { name } : undefined;
  }
  const dynamic = parts.filter((part) => typeof part !== 'string');
  const fixed = parts.filter((part) => typeof part === 'string').join('');
  const shown = parts.map((part) => (typeof part === 'string' ? part : `\${${part.expr}}`)).join('');
  const alone = fixed.trim() === '' && dynamic.length === 1;
  const name: Name = { name: null, nameExpression: alone ? dynamic[0]!.expr : `\`${shown.trim()}\`` };
  if (alone && dynamic[0]!.options) {
    return { ...name, nameOptions: dynamic[0]!.options };
  }
  // A pattern with hardly any fixed text would match anything.
  if (fixed.replace(/[^\p{L}]/gu, '').length >= 2) {
    const body = parts.map((part) => (typeof part === 'string' ? escape(collapse(part).toLowerCase()) : '.+')).join('');
    name.namePattern = `^${body.trim()}$`;
  }
  return name;
}
