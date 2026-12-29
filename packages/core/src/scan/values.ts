// Reads the text and attributes an expression can stand for.
import type { Node } from './module.ts';
import type { Part } from './model.ts';

export const source = (code: string, node: Node) => code.slice(node.start, node.end).replace(/\s+/g, ' ');

export function partsOf(node: Node | null | undefined, code: string): Part[] {
  if (!node) return [];
  switch (node.type) {
    case 'Literal':
      return typeof node.value === 'string' || typeof node.value === 'number' ? [String(node.value)] : [];
    case 'TemplateLiteral':
      return node.quasis.flatMap((quasi: Node, index: number) => [
        quasi.value.cooked ?? quasi.value.raw,
        ...(node.expressions[index] ? partsOf(node.expressions[index], code) : []),
      ]);
    case 'BinaryExpression':
      if (node.operator === '+') return [...partsOf(node.left, code), ...partsOf(node.right, code)];
      break;
    case 'ParenthesizedExpression':
    case 'TSAsExpression':
    case 'TSNonNullExpression':
    case 'JSXExpressionContainer':
      return partsOf(node.expression, code);
    case 'ConditionalExpression': {
      // Conditions nested in one another still only choose among the texts written there.
      const options = [node.consequent, node.alternate].flatMap((branch: Node): (string | undefined)[] => {
        const [only, ...rest] = partsOf(branch, code);
        if (rest.length) return [undefined];
        return typeof only === 'string' ? [only] : (only?.options ?? [undefined]);
      });
      if (options.every((option) => option !== undefined)) return [{ expr: source(code, node), options: options as string[] }];
      break;
    }
    case 'JSXEmptyExpression':
      return [];
  }
  return [{ expr: source(code, node) }];
}

// The value of a property in an object literal, by its written key.
export function propertiesOf(node: Node): [string, Node][] {
  return node.properties
    .filter((property: Node) => property.type === 'Property')
    .map((property: Node) => [property.key.name ?? String(property.key.value), property.value]);
}
