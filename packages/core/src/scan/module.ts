// Reads one JavaScript or TypeScript module into a syntax tree and lists what it imports and defines.
import { parseSync, visitorKeys } from 'oxc-parser';

// oxc returns ESTree; only the fields read here are needed, so nodes stay loosely typed.
export type Node = { type: string; start: number; end: number; [key: string]: any };

export interface Definition {
  id: string;
  name: string;
  params: Node[];
  body: Node;
  node: Node;
}

export interface Module {
  file: string;
  code: string;
  program: Node;
  error?: string;
  // Local name -> where it comes from ("*" for a namespace).
  imports: Map<string, { from: string; name: string }>;
  // Exported name -> local name, or a re-export from another module.
  exports: Map<string, { local?: string; from?: string; name?: string }>;
  reexportAll: string[];
  specifiers: string[];
  definitions: Map<string, Definition>;
}

export function children(node: Node): Node[] {
  const found: Node[] = [];
  for (const key of visitorKeys[node.type] ?? []) {
    const value = node[key];
    if (Array.isArray(value)) found.push(...value.filter((item): item is Node => item?.type !== undefined));
    else if (value?.type !== undefined) found.push(value);
  }
  return found;
}

export const isFunction = (node: Node | null | undefined): boolean =>
  node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression' || node?.type === 'FunctionDeclaration';

// The address an expression stands for, with "*" for the parts that only the run knows.
export function computed(node: Node): string | undefined {
  if (node.type === 'Literal') return typeof node.value === 'string' ? node.value : undefined;
  if (node.type === 'TemplateLiteral') return node.quasis.map((quasi: Node) => String(quasi.value.cooked ?? '')).join('*');
  if (node.type !== 'BinaryExpression' || node.operator !== '+') return undefined;
  const [left, right] = [computed(node.left), computed(node.right)];
  return left === undefined && right === undefined ? undefined : `${left ?? '*'}${right ?? '*'}`;
}

export function readModule(file: string, code: string): Module {
  const lang = /\.tsx$/i.test(file) ? 'tsx' : /\.ts$/i.test(file) ? 'ts' : 'jsx';
  const parsed = parseSync(file, code, { lang });
  const module: Module = {
    file,
    code,
    program: parsed.program as unknown as Node,
    imports: new Map(),
    exports: new Map(),
    reexportAll: [],
    specifiers: [],
    definitions: new Map(),
  };
  const error = parsed.errors.find((item) => item.severity === 'Error');
  if (error) module.error = error.message;

  const define = (name: string, fn: Node) => {
    if (!module.definitions.has(name)) {
      module.definitions.set(name, { id: `${file}#${name}`, name, params: fn.params, body: fn.body, node: fn });
    }
  };
  const visit = (node: Node) => {
    const source: string | undefined = typeof node.source?.value === 'string' ? node.source.value : undefined;
    if (source && /^(Import|Export)/.test(node.type)) module.specifiers.push(source);
    if (node.type === 'ImportDeclaration') {
      for (const specifier of node.specifiers) {
        const name =
          specifier.type === 'ImportDefaultSpecifier' ? 'default' : specifier.type === 'ImportNamespaceSpecifier' ? '*' : specifier.imported.name;
        module.imports.set(specifier.local.name, { from: source!, name });
      }
    } else if (node.type === 'ExportAllDeclaration') module.reexportAll.push(source!);
    else if (node.type === 'ExportNamedDeclaration') {
      for (const specifier of node.specifiers) {
        const exported = specifier.exported.name ?? specifier.exported.value;
        module.exports.set(exported, source ? { from: source, name: specifier.local.name } : { local: specifier.local.name });
      }
      const declared = node.declaration;
      for (const item of declared?.declarations ?? (declared?.id ? [declared] : [])) {
        if (item.id?.name) module.exports.set(item.id.name, { local: item.id.name });
      }
    } else if (node.type === 'ExportDefaultDeclaration') {
      const declared = node.declaration;
      const local = declared.id?.name ?? declared.name ?? 'default';
      module.exports.set('default', { local });
      if (isFunction(declared)) define(local, declared);
    } else if (node.type === 'FunctionDeclaration' && node.id) define(node.id.name, node);
    else if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
      // Components are often wrapped, as in memo(...) or forwardRef(...).
      let value: Node | undefined = node.init ?? undefined;
      while (value?.type === 'CallExpression' && /^[A-Z]/.test(node.id.name)) value = value.arguments[0];
      if (isFunction(value)) define(node.id.name, value!);
    }
    if (node.type === 'ImportExpression') {
      const loaded = computed(node.source);
      if (loaded) module.specifiers.push(loaded);
    }
    // import.meta.glob('./pages/*.tsx') and require.context('./pages', true, /\.tsx$/) load what matches.
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
      const { object, property } = node.callee;
      const first: Node | undefined = node.arguments[0];
      if (object.type === 'MetaProperty' && /^glob(Eager)?$/.test(property.name ?? '')) {
        for (const item of first?.type === 'ArrayExpression' ? first.elements : [first]) {
          const pattern = item && computed(item);
          if (pattern && !pattern.startsWith('!')) module.specifiers.push(pattern);
        }
      } else if (object.name === 'require' && property.name === 'context' && typeof first?.value === 'string') {
        module.specifiers.push(`${first.value.replace(/\/$/, '')}/${node.arguments[1]?.value === true ? '**/' : ''}*`);
      }
    }
    for (const child of children(node)) visit(child);
  };
  visit(module.program);
  return module;
}
