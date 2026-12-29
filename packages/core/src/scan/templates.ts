// A template is a component or factory that stands for one control; each use of it is a control.
import type { Kind } from '../kinds.ts';
import { isLabelProp, literal, type Element, type Part } from './model.ts';
import { isFunction, type Definition, type Node } from './module.ts';
import { partsOf, propertiesOf } from './values.ts';

export interface Template {
  kind: Kind;
  el: Element;
  label: Part[] | undefined;
  // Where the control is written inside the definition, so it is not listed twice.
  site: string;
}

// Maps how a definition's body refers to its inputs onto what one use of it passes.
export type Lookup = (expression: string) => Part[] | undefined;

export function instantiate(template: Template, lookup: Lookup): { el: Element; label: Part[] | undefined } {
  const fill = (parts: Part[]): Part[] => parts.flatMap((part) => (typeof part === 'string' ? [part] : (lookup(part.expr) ?? [part])));
  const el: Element = {
    ...template.el,
    attrs: new Map([...template.el.attrs].map(([name, parts]) => [name, fill(parts)])),
    text: fill(template.el.text),
  };
  return { el, label: template.label && fill(template.label) };
}

export function componentLookup(definition: Definition, attrs: Map<string, Part[]>, text: Part[]): Lookup {
  const names = new Map<string, string>();
  const [props] = definition.params;
  if (props?.type === 'ObjectPattern') {
    for (const [prop, value] of propertiesOf(props)) {
      const local = value.type === 'AssignmentPattern' ? value.left : value;
      if (local.type === 'Identifier') names.set(local.name, prop);
    }
  } else if (props?.type === 'Identifier') {
    return (expression) => (expression.startsWith(`${props.name}.`) ? passed(expression.slice(props.name.length + 1)) : undefined);
  }
  function passed(prop: string): Part[] | undefined {
    if (prop === 'children') return text.some((part) => typeof part !== 'string' || part.trim()) ? text : attrs.get(prop);
    return attrs.get(prop);
  }
  return (expression) => {
    const prop = names.get(expression);
    return prop === undefined ? undefined : passed(prop);
  };
}

export function functionLookup(definition: Definition, args: Node[], code: string): Lookup {
  const values = new Map<string, Part[]>();
  definition.params.forEach((param, index) => {
    const arg = args[index];
    const local = param.type === 'AssignmentPattern' ? param.left : param;
    if (local.type === 'Identifier') {
      if (!arg || isFunction(arg)) return;
      values.set(local.name, partsOf(arg, code));
      if (arg.type === 'ObjectExpression') {
        for (const [key, value] of propertiesOf(arg)) values.set(`${local.name}.${key}`, partsOf(value, code));
      }
    } else if (local.type === 'ObjectPattern' && arg?.type === 'ObjectExpression') {
      const given = new Map(propertiesOf(arg));
      for (const [key, pattern] of propertiesOf(local)) {
        const target = pattern.type === 'AssignmentPattern' ? pattern.left : pattern;
        const value = given.get(key);
        if (value && target.type === 'Identifier') values.set(target.name, partsOf(value, code));
      }
    }
  });
  return (expression) => values.get(expression);
}

const FORWARDED = new Set([
  ...['children', 'label', 'title', 'text', 'name', 'caption', 'aria-label', 'ariaLabel'],
  ...['labelText', 'titleText', 'fieldLabel', 'buttonLabel', 'accessibilityLabel'],
]);

// Whether a component's only control takes its name from what the component is given.
export function forwardsProps(definition: Definition, template: Template): boolean {
  const [props] = definition.params;
  if (!props) return false;
  if (template.el.spread) return true;
  const probe = new Map([...FORWARDED].map((name): [string, Part[]] => [name, ['\0']]));
  const filled = instantiate(template, componentLookup(definition, probe, ['\0']));
  const attrs = [...filled.el.attrs].filter(([name]) => ['aria-label', 'title', 'text', 'placeholder'].includes(name) || isLabelProp(name));
  const parts = [filled.label, filled.el.text, ...attrs.map(([, value]) => value)];
  return parts.some((list) => list && literal(list)?.includes('\0'));
}
