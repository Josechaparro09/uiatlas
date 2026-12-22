// Controls written as markup, in an HTML file or inside a string.
import type { Kind } from '../kinds.ts';
import type { MarkupNode } from './markup.ts';
import { element, HANDLER, nativeKind, type Element, type Part } from './model.ts';

export interface MarkupControl {
  kind: Kind;
  el: Element;
  label: Part[] | undefined;
  start: number;
  conditions: string[];
}

// Holes are the expressions of a template string, marked in the text as \u0001<number>\u0001.
export function markupControls(root: MarkupNode, components: Record<string, Kind>, holes: Part[] = []): MarkupControl[] {
  const parts = (text: string): Part[] => text.split('\u0001').map((piece, index) => (index % 2 ? holes[Number(piece)]! : piece));
  const controls: (MarkupControl & { id: string | undefined })[] = [];
  const labels = new Map<string, Part[]>();

  const convert = (node: MarkupNode): Element => {
    const el = element(node.tag);
    for (const [name, value] of node.attrs) {
      el.attrs.set(name, parts(value));
      if (HANDLER.test(name)) el.clickable = true;
    }
    el.text = textOf(node);
    return el;
  };
  const textOf = (node: MarkupNode): Part[] =>
    node.children.flatMap((child): Part[] => {
      if (typeof child === 'string') return parts(child);
      if (child.tag === 'script' || child.tag === 'style' || child.tag === 'svg') return [];
      const inner = convert(child);
      if (nativeKind(inner)) return [];
      return inner.attrs.get('aria-label') ?? inner.attrs.get('alt') ?? inner.text;
    });

  const visit = (node: MarkupNode, label: Part[] | undefined) => {
    for (const child of node.children) {
      if (typeof child === 'string') continue;
      const el = convert(child);
      let inner = label;
      if (child.tag === 'label') {
        inner = el.text;
        const target = child.attrs.get('for');
        if (target) labels.set(target, el.text);
      }
      const kind = components[child.tag] ?? nativeKind(el);
      if (kind) controls.push({ kind, el, label: inner, start: child.start, conditions: [], id: child.attrs.get('id') });
      visit(child, inner);
    }
  };
  visit(root, undefined);
  return controls.map(({ id, ...control }) => ({ ...control, label: control.label ?? (id ? labels.get(id) : undefined) }));
}
