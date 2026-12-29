// The values an item can have when controls are written inside a loop over a list in the source.
import { children, isFunction, type Module, type Node } from './module.ts';
import type { Part } from './model.ts';
import { partsOf, propertiesOf } from './values.ts';

// Expression as written inside the loop -> the values it takes.
export type Values = Map<string, string[]>;

const KEEPS_ITEMS = new Set(['filter', 'slice', 'sort', 'toSorted', 'reverse', 'toReversed']);

interface Constant {
  found?: Node;
  added: Node[];
}

const constants = new WeakMap<Module, Map<string, Constant>>();

// Every constant of a module with what is pushed into it, gathered once for all the times it is asked.
function constantsOf(module: Module): Map<string, Constant> {
  const known = constants.get(module);
  if (known) return known;
  const all = new Map<string, Constant>();
  const entry = (name: string) => {
    const constant = all.get(name) ?? { added: [] };
    all.set(name, constant);
    return constant;
  };
  const visit = (node: Node) => {
    if (node.type === 'VariableDeclarator' && node.id.name && node.init) entry(node.id.name).found ??= node.init;
    const callee = node.type === 'CallExpression' ? node.callee : undefined;
    if (callee?.object?.name && ['push', 'unshift'].includes(callee.property.name)) entry(callee.object.name).added.push(...node.arguments);
    children(node).forEach(visit);
  };
  visit(module.program);
  constants.set(module, all);
  return all;
}

// What a constant of a module is set to, including what is pushed into it later.
export function valueOf(module: Module, name: string): Node | undefined {
  const { found, added } = constantsOf(module).get(name) ?? { added: [] };
  if (!found || !added.length) return found;
  const spread: Node = { type: 'SpreadElement', argument: found, start: found.start, end: found.end };
  return { type: 'ArrayExpression', elements: [spread, ...added], start: found.start, end: found.end };
}

// The entries of a list that is written out: arrays, with whatever they spread or add on condition,
// and the keys, values or pairs of an object.
export function entriesOf(node: Node, find: (name: string) => Node | undefined): Node[] | undefined {
  if (['TSAsExpression', 'TSSatisfiesExpression', 'ParenthesizedExpression'].includes(node.type)) return entriesOf(node.expression, find);
  if (node.type === 'ConditionalExpression') {
    const branches = [node.consequent, node.alternate].map((branch: Node) => entriesOf(branch, find));
    return branches.every(Boolean) ? branches.flatMap((entries) => entries!) : undefined;
  }
  if (node.type === 'ArrayExpression') {
    return node.elements.flatMap((element: Node | null): Node[] => {
      if (!element) return [];
      if (element.type === 'SpreadElement') return entriesOf(element.argument, find) ?? [];
      if (element.type === 'LogicalExpression') return [element.right];
      if (element.type === 'ConditionalExpression') return [element.consequent, element.alternate];
      return [element];
    });
  }
  if (node.type === 'Identifier') {
    const value = find(node.name);
    return value && entriesOf(value, find);
  }
  if (node.type !== 'CallExpression') return undefined;
  const { object, property } = node.callee;
  if (KEEPS_ITEMS.has(property?.name)) return entriesOf(object, find);
  if (object?.name !== 'Object' || !['keys', 'values', 'entries'].includes(property.name)) return undefined;
  let value: Node | undefined = node.arguments[0];
  if (value?.type === 'Identifier') value = find(value.name);
  while (value?.type === 'TSAsExpression' || value?.type === 'TSSatisfiesExpression') value = value.expression;
  if (value?.type !== 'ObjectExpression') return undefined;
  return propertiesOf(value).map(([name, item]): Node => {
    const key: Node = { type: 'Literal', value: name, start: item.start, end: item.end };
    if (property.name === 'keys') return key;
    return property.name === 'values' ? item : { type: 'ArrayExpression', elements: [key, item], start: item.start, end: item.end };
  });
}

export function itemValues(entries: Node[], item: Node | undefined, code: string): Values {
  const values: Values = new Map();
  const add = (expression: string, node: Node) => {
    const [only, ...rest] = partsOf(node, code);
    if (typeof only !== 'string' || rest.length) return;
    values.set(expression, [...(values.get(expression) ?? []), only]);
  };
  if (!item) return values;
  for (const entry of entries) {
    if (item.type === 'ArrayPattern') {
      item.elements.forEach((name: Node | null, index: number) => {
        const value = entry.elements?.[index];
        if (name?.type === 'Identifier' && value) add(name.name, value);
      });
    } else if (entry.type !== 'ObjectExpression') {
      if (item.type === 'Identifier') add(item.name, entry);
    } else if (item.type === 'Identifier') {
      for (const [key, value] of propertiesOf(entry)) add(`${item.name}.${key}`, value);
    } else if (item.type === 'ObjectPattern') {
      const properties = new Map(propertiesOf(entry));
      for (const [key, pattern] of propertiesOf(item)) {
        const value = properties.get(key);
        if (value && pattern.type === 'Identifier') add(pattern.name, value);
      }
    }
  }
  return values;
}

export const itemParameter = (callback: Node | undefined): Node | undefined => (isFunction(callback) ? callback!.params[0] : undefined);

export function withOptions(parts: Part[], values: Values): Part[] {
  return parts.map((part) => {
    if (typeof part === 'string') return part;
    const options = values.get(part.expr);
    return options ? { ...part, options: [...new Set(options)] } : part;
  });
}
