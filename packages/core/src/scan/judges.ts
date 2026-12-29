// The checks of the source as code that can be run on a value: validation functions, the tests of
// the "if" that reports an error, and refinements, with what they use from their own module and the
// local ones it imports. What uses a library or anything else that is not there cannot be run, and
// says nothing.
import { dirname, resolve } from 'node:path';
import { children, readModule, type Module, type Node } from './module.ts';

// "rule" returns nothing, or true, for a good value and a message or false for a bad one; "holds" is
// truthy for a good value; "fails" is truthy for a bad one.
export interface Judge {
  code: string;
  kind: 'rule' | 'holds' | 'fails';
  // The values it reads by name; null for one that is handed the value.
  reads: string[] | null;
  // The expressions written in what it runs, which say what its values look like.
  patterns: { source: string; flags: string }[];
  // What the constants it looks a value up in say that value may be, by the name it reads the value
  // by; '' for the one it is handed.
  domains?: Record<string, string[]>;
  // The words and the figures written in what it runs.
  words?: string[];
  numbers?: number[];
}

const GLOBALS = new Set([
  'Math', 'Number', 'String', 'Date', 'RegExp', 'Array', 'Object', 'Boolean', 'Promise', 'Error', 'JSON', 'Set', 'Map', 'Intl',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'Infinity', 'NaN', 'undefined', 'BigInt', 'Symbol', 'encodeURIComponent', 'decodeURIComponent',
]);

const walk = (node: Node, visit: (node: Node, parent: Node | undefined) => void, parent?: Node) => {
  visit(node, parent);
  for (const child of children(node)) walk(child, visit, node);
};

export const hasMarkup = (node: Node) => {
  let found = false;
  walk(node, (item) => (found ||= item.type === 'JSXElement' || item.type === 'JSXFragment'));
  return found;
};

// The source of a node with what only TypeScript reads taken out.
function plainCode(code: string, node: Node): string {
  const cuts: [number, number][] = [];
  walk(node, (item) => {
    if (item.type === 'TSTypeAnnotation' || item.type === 'TSTypeParameterDeclaration' || item.type === 'TSTypeParameterInstantiation') cuts.push([item.start, item.end]);
    else if (item.type === 'TSAsExpression' || item.type === 'TSSatisfiesExpression' || item.type === 'TSNonNullExpression') cuts.push([item.expression.end, item.end]);
  });
  let out = '';
  let at = node.start;
  for (const [start, end] of cuts.sort((a, b) => a[0] - b[0])) {
    if (start < at) continue;
    out += code.slice(at, start);
    at = end;
  }
  return out + code.slice(at, node.end);
}

// The names that a piece of code uses and does not declare, and how it uses each.
function used(node: Node) {
  const declared = new Set<string>();
  const names = new Map<string, { member: boolean; called: boolean; plain: boolean }>();
  const members = new Map<string, Set<string>>();
  const declare = (pattern: Node) => {
    walk(pattern, (item) => {
      if (item.type === 'Identifier') declared.add(item.name);
    });
  };
  walk(node, (item, parent) => {
    if (item.type === 'VariableDeclarator') declare(item.id);
    if (/Function/.test(item.type)) for (const param of item.params ?? []) declare(param);
    if (item.type !== 'Identifier' || parent?.type?.startsWith('TS')) return;
    if (parent?.type === 'MemberExpression' && parent.property === item && !parent.computed) return;
    if (parent?.type === 'Property' && parent.key === item && !parent.computed && !parent.shorthand) return;
    const use = names.get(item.name) ?? { member: false, called: false, plain: false };
    names.set(item.name, use);
    if (parent?.type === 'MemberExpression' && parent.object === item) {
      use.member = true;
      if (!parent.computed) members.set(item.name, (members.get(item.name) ?? new Set()).add(parent.property.name));
    } else if ((parent?.type === 'CallExpression' || parent?.type === 'NewExpression') && parent.callee === item) use.called = true;
    else use.plain = true;
  });
  return { declared, names, members };
}

const EFFECT = '\0';

// The names that a statement gives a new value, or adds to.
function written(node: Node) {
  const names = new Set<string>();
  walk(node, (item) => {
    let target: Node | undefined =
      item.type === 'AssignmentExpression'
        ? item.left
        : item.type === 'UpdateExpression'
          ? item.argument
          : item.type === 'CallExpression' && /^(push|set|add|unshift)$/.test(item.callee.property?.name ?? '')
            ? item.callee.object
            : undefined;
    while (target?.type === 'MemberExpression') target = target.object;
    if (target?.type === 'Identifier') names.add(target.name);
  });
  return names;
}

// The strings and figures written in a piece of code.
function literals(node: Node) {
  const words = new Set<string>();
  const numbers = new Set<number>();
  walk(node, (item) => {
    if (item.type !== 'Literal') return;
    if (typeof item.value === 'string') words.add(item.value);
    else if (typeof item.value === 'number') numbers.add(item.value);
  });
  return { words, numbers };
}

// What each constant may be looked up with: the keys of an object, the items of a list or a set.
function listed(value: Node): string[] {
  const list = value.type === 'NewExpression' && value.callee.name === 'Set' ? value.arguments[0] : value;
  if (list?.type === 'ArrayExpression') return list.elements.flatMap((item: Node | null) => (item?.type === 'Literal' && typeof item.value === 'string' ? [item.value] : []));
  if (list?.type !== 'ObjectExpression') return [];
  return list.properties.flatMap((property: Node) => (property.type === 'Property' && !property.computed ? [String(property.key.name ?? property.key.value)] : []));
}

// Where a value is looked up in a constant: CONST[value], value in CONST, CONST.includes(value).
function lookups(node: Node, constants: Map<string, string[]>, handed: string, domains: Record<string, string[]>) {
  const nameOf = (value: Node | undefined): string | undefined =>
    value?.type === 'MemberExpression' && !value.computed ? value.property.name : value?.type === 'Identifier' ? (value.name === handed ? '' : value.name) : undefined;
  const constantOf = (value: Node | undefined): string[] | undefined => {
    if (value?.type === 'Identifier') return constants.get(value.name);
    const keys = value?.type === 'CallExpression' && value.callee.object?.name === 'Object' && value.callee.property.name === 'keys';
    return keys ? constantOf(value!.arguments[0]) : undefined;
  };
  walk(node, (item) => {
    const [from, value]: [Node | undefined, Node | undefined] =
      item.type === 'MemberExpression' && item.computed
        ? [item.object, item.property]
        : item.type === 'BinaryExpression' && item.operator === 'in'
          ? [item.right, item.left]
          : item.type === 'CallExpression' && /^(includes|has|indexOf)$/.test(item.callee.property?.name ?? '')
            ? [item.callee.object, item.arguments[0]]
            : [undefined, undefined];
    const list = constantOf(from);
    const name = nameOf(value);
    if (list?.length && name !== undefined) domains[name] = [...new Set([...(domains[name] ?? []), ...list])];
  });
}

// What a module declares at its top, and what it takes from local modules, as statements that each
// stand on their own.
export function preludes(modules: Map<string, Module>, find: (specifier: string, from: string) => string | undefined) {
  const done = new Map<string, Map<string, string>>();
  const of = (module: Module): Map<string, string> => {
    const known = done.get(module.file);
    if (known) return known;
    const found = new Map<string, string>();
    done.set(module.file, found);
    for (const [local, { from, name }] of module.imports) {
      const file = find(from, module.file) ?? (from.startsWith('.') ? resolve(dirname(module.file), from) : undefined);
      const other = file ? modules.get(file) : undefined;
      if (!other) continue;
      const theirs = of(other);
      const exported = other.exports.get(name)?.local ?? name;
      // Under another name here, what they call it may be something else in this module.
      for (const [each, statement] of theirs) if (each !== local || local === exported) found.set(each, statement);
      if (local !== exported && theirs.has(exported)) found.set(local, `var ${local} = ${exported};`);
    }
    for (const statement of module.program.body as Node[]) {
      const declared = statement.type.startsWith('Export') ? statement.declaration : statement;
      if (!declared || hasMarkup(declared)) continue;
      const items = declared.type === 'VariableDeclaration' ? declared.declarations : declared.type === 'FunctionDeclaration' ? [declared] : [];
      for (const item of items) {
        const value = item.type === 'FunctionDeclaration' ? item : item.init;
        if (item.id?.type !== 'Identifier' || !value) continue;
        const name: string = item.id.name;
        found.set(name, `var ${name}; try { ${name} = (${plainCode(module.code, value)}); } catch {}`);
      }
    }
    // What fills or changes one of them after it is declared, such as a loop over a lookup table. It
    // is kept under the names it writes, and run where one of them is used.
    for (const statement of module.program.body as Node[]) {
      if (!/^(For|ForOf|ForIn|Expression)Statement$/.test(statement.type) || hasMarkup(statement)) continue;
      const writes = [...written(statement)].filter((name) => found.has(name));
      if (writes.length) found.set(`${EFFECT}${writes.join(',')}${EFFECT}${module.file}:${statement.start}`, `try { ${plainCode(module.code, statement)} } catch {}`);
    }
    return found;
  };
  return (module: Module) => of(module);
}

// The statements before a test, in the blocks around it, that make what it reads.
function before(test: Node, guards: Node[], blocks: Node[][], prelude: Map<string, string>): Node[] {
  const wanted = new Set([test, ...guards].flatMap((node) => [...used(node).names.keys()]));
  const needed: Node[] = [];
  for (const statement of blocks.flat().reverse()) {
    // What it is part of is not before it.
    if (statement.end > test.start) continue;
    if (statement.type === 'VariableDeclaration') {
      // Another name for something that holds the values, such as state, is read as they are.
      if (statement.declarations.every((item: Node) => item.init?.type === 'Identifier' && !prelude.has(item.init.name))) continue;
      const names = used(statement).declared;
      if (![...names].some((name) => wanted.has(name))) continue;
      // What is made by something that cannot be run, such as state, is taken from the values.
      const calls = [...used(statement).names].some(([name, use]) => use.called && !GLOBALS.has(name) && !prelude.has(name));
      if (calls) continue;
      for (const item of statement.declarations) if (item.init) for (const name of used(item.init).names.keys()) wanted.add(name);
    } else if (statement.type === 'ExpressionStatement') {
      // Such as moving a date that was just made.
      let object = statement.expression.callee?.object;
      while (object?.type === 'MemberExpression') object = object.object;
      if (object?.type !== 'Identifier' || !wanted.has(object.name)) continue;
    } else continue;
    needed.unshift(statement);
  }
  return needed;
}

// A condition that the test is under: it says nothing where the condition does not hold.
export interface Guard {
  test: Node;
  negate: boolean;
}

export function judge(module: Module, prelude: Map<string, string>, node: Node, kind: Judge['kind'], blocks: Node[][] = [], guards: Guard[] = []): Judge | undefined {
  const isFunction = /Function/.test(node.type);
  // A function by its name is run as it stands.
  const named = node.type === 'Identifier';
  const under = isFunction || named ? [] : guards;
  const steps = isFunction || named ? [] : before(node, under.map((guard) => guard.test), blocks, prelude);
  const parts = named ? [] : [...steps, node].map(used);
  const declared = new Set(parts.flatMap((part) => [...part.declared]));
  const bindings: string[] = [];
  const reads = new Set<string>();
  const seen = new Set<string>();
  for (const part of parts) {
    for (const [name, use] of part.names) {
      if (seen.has(name) || declared.has(name) || GLOBALS.has(name) || prelude.has(name)) continue;
      seen.add(name);
      // How a form is asked for another of its values.
      if (ACCESSORS.has(name)) {
        bindings.push(`var ${name} = __values.getFieldValue;`);
        continue;
      }
      if (use.called) return undefined;
      // What has members read off it holds the values; a bare name is one of them.
      if (use.member && !use.plain) {
        bindings.push(`var ${name} = __values;`);
        for (const each of parts) for (const member of each.members.get(name) ?? []) reads.add(member);
      } else {
        bindings.push(`if (!(${JSON.stringify(name)} in __values)) return '?'; var ${name} = __values[${JSON.stringify(name)}];`);
        reads.add(name);
      }
    }
  }
  const source = plainCode(module.code, node);
  // Only a condition whose values are all there can say that the test is not reached.
  const conditions = under.flatMap(({ test, negate }) => {
    const part = used(test);
    const present: string[] = [];
    for (const [name, use] of part.names) {
      if (GLOBALS.has(name) || prelude.has(name) || declared.has(name)) continue;
      if (use.called) return [];
      if (use.member && !use.plain) {
        if (!bindings.some((binding) => binding.startsWith(`var ${name} =`))) bindings.push(`var ${name} = __values;`);
        present.push(...[...(part.members.get(name) ?? [])].map((member) => `__values[${JSON.stringify(member)}] !== undefined`));
      } else {
        if (!seen.has(name)) bindings.push(`var ${name} = __values[${JSON.stringify(name)}];`);
        present.push(`__values[${JSON.stringify(name)}] !== undefined`);
      }
    }
    return [`if (${[...present, `${negate ? '' : '!'}(${plainCode(module.code, test)})`].join(' && ')}) return '?';`];
  });
  let body: string;
  // Whether it is handed the value it checks, and so is about no other field.
  let handed = named;
  if (named) body = `return ${node.name}(__v);`;
  else if (!isFunction) body = `${[...steps.map((step) => plainCode(module.code, step)), ...conditions].join('\n')}\nreturn (${source});`;
  else {
    const params: Node[] = node.params;
    const first = params[0]?.type === 'Identifier' ? params[0].name : '';
    // Some validators are handed the rule first and the value second.
    const second = params.length > 1 && /^(_+|_?rule)$/i.test(first);
    const own = params[second ? 1 : 0];
    const name = own?.type === 'Identifier' ? own.name : '';
    const part = used(node.body);
    const whole = own?.type === 'ObjectPattern' || (part.names.get(name)?.member === true && [...(part.members.get(name) ?? [])].some((member) => !STRING_MEMBERS.has(member)));
    const value = whole ? '__values' : '__v';
    handed = !whole && params.length > 0;
    const context = '{ addIssue: (issue) => { if (!issue?.path || issue.path.includes(__key)) __issues++; } }';
    const rest = second ? `undefined, ${value}` : `${value}, ${params[1] && /ctx|context/i.test(params[1].name ?? '') ? context : '__values'}`;
    body = `var __issues = 0;\nvar __result = (${source})(${rest});\nreturn __issues ? false : ${kind === 'holds' && /ctx|context/i.test(params[1]?.name ?? '') ? 'true' : '__result'};`;
    if (whole) for (const member of part.members.get(name) ?? []) reads.add(member);
  }
  const needed = new Set<string>();
  const need = (text: string) => {
    for (const [name, statement] of prelude) {
      if (name.startsWith(EFFECT) || needed.has(name) || !new RegExp(`(?<![\\w$.])${name.replace(/\$/g, '\\$')}(?![\\w$])`).test(text)) continue;
      needed.add(name);
      need(statement.slice(statement.indexOf('=') + 1));
    }
  };
  need(source + body);
  for (let more = true; more; ) {
    more = false;
    for (const [name, statement] of prelude) {
      if (!name.startsWith(EFFECT) || needed.has(name) || !name.split(EFFECT)[1]!.split(',').some((each) => needed.has(each))) continue;
      needed.add(name);
      more = true;
      need(statement);
    }
  }
  const first = [...prelude].filter(([name]) => needed.has(name)).map(([, statement]) => statement);
  const patterns = new Map<string, { source: string; flags: string }>();
  const collect = (tree: Node) =>
    walk(tree, (item) => {
      if (item.type === 'Literal' && item.regex) patterns.set(item.regex.pattern, { source: item.regex.pattern, flags: item.regex.flags });
    });
  collect(node);
  const written = first.map((statement) => readModule('prelude.js', statement).program);
  for (const program of written) collect(program);
  const constants = new Map<string, string[]>();
  for (const program of written) {
    walk(program, (item) => {
      if (item.type !== 'AssignmentExpression' || item.left.type !== 'Identifier') return;
      const list = listed(item.right.type === 'ParenthesizedExpression' ? item.right.expression : item.right);
      if (list.length) constants.set(item.left.name, list);
    });
  }
  const domains: Record<string, string[]> = {};
  const words = new Set<string>();
  const numbers = new Set<number>();
  const param: Node | undefined = isFunction ? node.params[0] : undefined;
  for (const tree of [node, ...steps, ...written]) {
    lookups(tree, constants, param?.type === 'Identifier' ? param.name : '', domains);
    const found = literals(tree);
    for (const word of found.words) words.add(word);
    for (const figure of found.numbers) numbers.add(figure);
  }
  return {
    patterns: [...patterns.values()],
    domains,
    words: [...words],
    numbers: [...numbers],
    code: `${first.join('\n')}\nreturn (__v, __values, __key) => {\n${bindings.join('\n')}\n${body}\n};`,
    kind,
    reads: handed ? null : [...reads],
  };
}

const ACCESSORS = new Set(['getFieldValue', 'getValues']);

const STRING_MEMBERS = new Set([
  'length', 'trim', 'replace', 'replaceAll', 'match', 'split', 'slice', 'substring', 'toUpperCase', 'toLowerCase', 'includes', 'startsWith', 'endsWith', 'charAt', 'charCodeAt',
  'padStart', 'padEnd', 'indexOf', 'at', 'test', 'normalize', 'localeCompare',
]);
