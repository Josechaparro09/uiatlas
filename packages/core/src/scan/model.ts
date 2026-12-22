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

// Follows the order in which a browser computes accessible names.
export function nameOf(kind: Kind, el: Element, label: Part[] | undefined): Name {
  const attr = (name: string) => el.attrs.get(name);
  const fromContent = ['button', 'link', 'menuitem', 'other'].includes(kind) && !['input', 'select', 'textarea'].includes(el.tag);
  const type = literal(attr('type'));
  const candidates = [
    attr('aria-label'),
    attr('ariaLabel'),
    label,
    el.tag === 'input' && ['submit', 'button', 'reset'].includes(type ?? '') ? attr('value') : undefined,
    fromContent ? el.text : undefined,
    attr('alt'),
    attr('label'),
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

export function describe(parts: Part[]): Name | undefined {
  const merged = literal(parts);
  if (merged !== undefined) {
    const name = collapse(merged).trim();
    return name ? { name } : undefined;
  }
  const dynamic = parts.filter((part) => typeof part !== 'string');
  const fixed = parts.filter((part) => typeof part === 'string').join('');
  const written = parts.map((part) => (typeof part === 'string' ? part : `\${${part.expr}}`)).join('');
  const alone = fixed.trim() === '' && dynamic.length === 1;
  const name: Name = { name: null, nameExpression: alone ? dynamic[0]!.expr : `\`${written.trim()}\`` };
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
