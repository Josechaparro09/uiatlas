// Turns JSX and createElement-style calls into the shared element model.
import { children, type Node } from './module.ts';
import { element, HANDLER, literal, nativeKind, type Element, type Part } from './model.ts';
import { partsOf, propertiesOf, source } from './values.ts';

export function jsxTag(name: Node): string {
  if (name.type === 'JSXMemberExpression') return `${jsxTag(name.object)}.${name.property.name}`;
  if (name.type === 'JSXNamespacedName') return `${name.namespace.name}:${name.name.name}`;
  return name.name;
}

export function fromJsx(node: Node, code: string): Element {
  const el = element(jsxTag(node.openingElement.name));
  for (const attribute of node.openingElement.attributes) {
    if (attribute.type === 'JSXSpreadAttribute') {
      el.spread = true;
      continue;
    }
    const name = jsxTag(attribute.name);
    if (HANDLER.test(name)) el.clickable = true;
    el.attrs.set(name === 'htmlFor' ? 'for' : name, attribute.value ? partsOf(attribute.value, code) : ['true']);
  }
  el.text = jsxText(node, code);
  return el;
}

const containsJsx = (node: Node): boolean => node.type === 'JSXElement' || node.type === 'JSXFragment' || children(node).some(containsJsx);

function jsxText(node: Node, code: string): Part[] {
  return node.children.flatMap((child: Node): Part[] => {
    if (child.type === 'JSXText') return [child.value.replace(/\s*\n\s*/g, ' ')];
    if (child.type === 'JSXExpressionContainer') return containsJsx(child.expression) ? [] : partsOf(child.expression, code);
    if (child.type === 'JSXFragment') return jsxText(child, code);
    if (child.type !== 'JSXElement') return [];
    const inner = fromJsx(child, code);
    if (nativeKind(inner) || inner.tag === 'svg') return [];
    return inner.attrs.get('aria-label') ?? inner.attrs.get('alt') ?? inner.text;
  });
}

const PROPERTY_NAMES: Record<string, string> = { htmlFor: 'for', ariaLabel: 'aria-label', contentEditable: 'contenteditable' };
const TEXT_PROPERTIES = new Set(['textContent', 'innerText', 'text']);

export function setProperty(el: Element, name: string, value: Node, code: string) {
  if (HANDLER.test(name)) el.clickable = true;
  else if (TEXT_PROPERTIES.has(name)) el.text.push(...partsOf(value, code));
  else el.attrs.set(PROPERTY_NAMES[name] ?? name, partsOf(value, code));
}

// h('button', { onClick }, 'Save'): objects are attributes, the other arguments are content.
export function fromCall(tag: string, args: Node[], code: string, createsElement: (node: Node) => boolean): Element {
  const el = element(tag.split(/[.#]/)[0]!.toLowerCase());
  const content = (node: Node) => {
    if (node.type === 'ArrayExpression') node.elements.forEach((item: Node | null) => item && content(item));
    else if (node.type === 'ObjectExpression') {
      for (const [name, value] of propertiesOf(node)) setProperty(el, name, value, code);
    } else if (node.type === 'SpreadElement') el.text.push({ expr: source(code, node.argument) });
    else if (node.type === 'CallExpression') {
      if (!createsElement(node)) el.text.push({ expr: source(code, node) });
    } else el.text.push(...partsOf(node, code));
  };
  args.forEach(content);
  return el;
}

// The first argument of a call that reads as a label, for factories that do not show how they use it.
export function firstText(args: Node[], code: string): Part[] | undefined {
  for (const arg of args) {
    const parts = partsOf(arg, code);
    if (literal(parts)?.trim()) return parts;
  }
  return undefined;
}
