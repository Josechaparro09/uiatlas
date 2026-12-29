// The addresses the source code gives its router, such as "/equipment/:id".
import { readFile } from 'node:fs/promises';
import { collectFiles } from './files.ts';
import { readModule, type Node } from './module.ts';

// What makes an object with a "path" a route rather than any other object.
const ROUTE_KEYS = /^(element|component|Component|lazy|children|loader|getComponent|page)$/;

export async function routePatterns(dir: string, sources: string[]): Promise<string[]> {
  const found = new Set<string>();
  const { scripts } = await collectFiles(dir, sources);
  for (const file of scripts) {
    visit(readModule(file, (await readFile(file, 'utf8')).replace(/^\uFEFF/, '')).program, '', found);
  }
  return [...found];
}

function visit(node: unknown, base: string, found: Set<string>) {
  if (Array.isArray(node)) return node.forEach((item) => visit(item, base, found));
  if (!node || typeof node !== 'object') return;
  const element = node as Node;
  let path = base;
  const declared = declaredPath(element);
  if (declared !== undefined) {
    path = declared.startsWith('/') ? declared : `${base}/${declared}`;
    path = path.replace(/\/{2,}/g, '/').replace(/(.)\/$/, '$1') || '/';
    // "$id" is how some routers write ":id".
    found.add(path.replace(/\/\$(\w+)/g, '/:$1'));
  }
  for (const [key, value] of Object.entries(element)) if (key !== 'type') visit(value, path, found);
}

// A path made from parts, such as `/f/${id}`, has a parameter for each part the run makes.
const text = (node: Node | undefined): string | undefined => {
  if (!node) return undefined;
  if (node.type === 'JSXExpressionContainer') return text(node.expression);
  if (node.type !== 'TemplateLiteral') return node.type === 'Literal' && typeof node.value === 'string' ? node.value : undefined;
  return node.quasis
    .map((quasi: Node, index: number) => {
      const part = node.expressions[index];
      return `${quasi.value.cooked ?? ''}${part ? `:${part.name ?? part.property?.name ?? 'part'}` : ''}`;
    })
    .join('');
};

function declaredPath(node: Node): string | undefined {
  if (node.type === 'JSXElement') {
    const { name, attributes } = node.openingElement;
    if (!/Route$/.test(name.name ?? name.property?.name ?? '')) return undefined;
    return text(attributes.find((attribute: Node) => attribute.name?.name === 'path')?.value);
  }
  if (node.type !== 'ObjectExpression') return undefined;
  const property = (wanted: RegExp) => node.properties.find((item: Node) => wanted.test(item.key?.name ?? item.key?.value ?? ''));
  return property(ROUTE_KEYS) ? text(property(/^path$/)?.value) : undefined;
}
