// What the source says a value must be: the expressions, comparisons and schema calls written where
// a field is checked, each with the names it checks and what it says when the check fails.
import { readFile } from 'node:fs/promises';
import type { Project } from '../config.ts';
import { normalise } from '../kinds.ts';
import { collectFiles, resolveImport, resolveImports } from './files.ts';
import { hasMarkup, judge, preludes, type Guard, type Judge } from './judges.ts';
import { children, isFunction, readModule, type Module, type Node } from './module.ts';

export interface Constraint {
  // Names of what is checked, such as a property or a field of the values.
  keys: string[];
  // The one of them that the check is written for, where the source says so.
  of?: string;
  // What may be said when it fails.
  messages: string[];
  patterns: { source: string; flags: string }[];
  // What a value is compared with, and what its length is compared with.
  numbers: number[];
  lengths: number[];
  // What it may be, start or end with, or contain.
  texts: string[];
  // "email" and the like, asked for by name.
  formats: string[];
  // The check itself, where it can be run.
  judges: Judge[];
  // How the control it is for writes a date, such as "DD/MM/YYYY".
  written?: string;
  file: string;
}

// What one module shows, to tell which of them a screen is made of, and what it imports.
export interface SourceFile {
  file: string;
  strings: Set<string>;
  imports: string[];
  // What each control is called in it, to the names its value goes by.
  labels: Map<string, string[]>;
}

export interface SourceRules {
  files?: SourceFile[];
  rules: Constraint[];
  // What a control is called in the source, to the names its value goes by.
  labels: Map<string, string[]>;
}

export const NO_RULES: SourceRules = { rules: [], labels: new Map() };

// Properties that say what kind of check it is, not what is checked.
const PARTS = new Set(['value', 'message', 'pattern', 'min', 'max', 'minLength', 'maxLength', 'required', 'validate', 'validator', 'rules', 'type', 'regex', 'length', 'error', 'params']);
const COMPARISONS = new Set(['<', '>', '<=', '>=', '==', '===', '!=', '!==']);
// What the values of a form are commonly read from.
const HOLDERS = /^(v|values|data|form|fields|input|state|body|payload|model|formData|formValues|draft|f)$/;
const LABELS = ['label', 'title', 'aria-label', 'placeholder'];

export async function constraints(project: Project): Promise<SourceRules> {
  const found = await collectFiles(project.dir, project.source);
  const modules = await Promise.all(found.scripts.map(async (file) => readModule(file, (await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))));
  // Constants written as such, by name, wherever they are declared.
  const constants = new Map<string, Node>();
  const collect = (node: Node) => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init && isConstant(node.init)) constants.set(node.id.name, node.init);
    for (const child of children(node)) collect(child);
  };
  for (const module of modules) collect(module.program);
  const byFile = new Map(modules.map((module) => [module.file, module]));
  const known = new Set(found.scripts);
  const resolveIn = (specifier: string, from: string) => resolveImport(specifier, from, known, found.roots);
  const prelude = preludes(byFile, resolveIn);
  const rules: Constraint[] = [];
  const labels = new Map<string, string[]>();
  const files: SourceFile[] = [];
  for (const module of modules) {
    const own = new Map<string, string[]>();
    const strings = new Set<string>();
    read(module, constants, prelude(module), rules, own, strings);
    for (const [label, keys] of own) labels.set(label, [...new Set([...(labels.get(label) ?? []), ...keys])]);
    files.push({ file: module.file, strings, imports: module.specifiers.flatMap((specifier) => resolveImports(specifier, module.file, known, found.roots)), labels: own });
  }
  return { rules, labels, files };
}


// What the source says of one screen: of the modules that show the most of what is on it, and those
// they import. All of it, where no module shows any.
export function scoped(source: SourceRules, shown: string[]): SourceRules {
  const texts = [...new Set(shown.map(normalise).filter((text) => text.length > 1))];
  const scores = (source.files ?? []).map((file) => ({ file, score: texts.filter((text) => file.strings.has(text)).length }));
  const best = Math.max(0, ...scores.map((item) => item.score));
  if (!best) return source;
  const byFile = new Map(source.files!.map((file) => [file.file, file]));
  const chosen = new Set(scores.filter((item) => item.score === best).map((item) => item.file.file));
  for (const file of chosen) for (const next of byFile.get(file)?.imports ?? []) chosen.add(next);
  const labels = new Map<string, string[]>();
  for (const file of chosen) for (const [label, keys] of byFile.get(file)?.labels ?? []) labels.set(label, [...new Set([...(labels.get(label) ?? []), ...keys])]);
  return { rules: source.rules.filter((rule) => chosen.has(rule.file)), labels, files: source.files! };
}

const isConstant = (node: Node) =>
  (node.type === 'Literal' && (node.regex !== undefined || typeof node.value === 'number' || typeof node.value === 'string')) ||
  (node.type === 'ArrayExpression' && node.elements.every((item: Node | null) => item?.type === 'Literal')) ||
  isThisYear(node);
const isThisYear = (node: Node) => node.type === 'CallExpression' && node.callee.property?.name === 'getFullYear' && node.callee.object?.type === 'NewExpression' && !node.callee.object.arguments.length;

const empty = (): Constraint => ({ keys: [], messages: [], patterns: [], numbers: [], lengths: [], texts: [], formats: [], judges: [], file: '' });
const says = (unit: Constraint) => unit.patterns.length + unit.numbers.length + unit.lengths.length + unit.texts.length + unit.formats.length + unit.judges.length + (unit.written ? 1 : 0) > 0;

// A comparison, a pattern tried on a value, or either of two such.
function isCondition(node: Node): boolean {
  if (node.type === 'BinaryExpression') return COMPARISONS.has(node.operator);
  if (node.type === 'LogicalExpression') return node.operator === '||' && (isCondition(node.left) || isCondition(node.right));
  return node.type === 'CallExpression' && /^(test|match)$/.test(node.callee.property?.name ?? '');
}

// The conditions of an "a && b && c" that is kept, returned or listed. One with a message in it, or
// kept under a name for what is wrong, says when something is bad, and is not of these.
function waitedFor(node: Node): Node[] {
  const held: Node[] =
    node.type === 'VariableDeclarator' && !/err|invalid|wrong|bad|warn|show/i.test(node.id.name ?? '')
      ? [node.init]
      : node.type === 'ReturnStatement'
        ? [node.argument]
        : node.type === 'ArrowFunctionExpression'
          ? [node.body]
          : node.type === 'ArrayExpression'
            ? node.elements
            : [];
  return held.flatMap((expression) => {
    if (expression?.type !== 'LogicalExpression' || expression.operator !== '&&') return [];
    const parts = (item: Node): Node[] => (item.type === 'LogicalExpression' && item.operator === '&&' ? [...parts(item.left), ...parts(item.right)] : [item]);
    const all = parts(expression);
    const says = (item: Node) => ['TemplateLiteral', 'ObjectExpression', 'JSXElement', 'JSXFragment'].includes(item.type) || typeof item.value === 'string';
    return all.some(says) ? [] : all.filter((item) => isCondition(item) && !hasMarkup(item));
  });
}

function read(module: Module, constants: Map<string, Node>, prelude: Map<string, string>, rules: Constraint[], labels: Map<string, string[]>, strings: Set<string>) {
  // The statements of the blocks around what is being read.
  const blocks: Node[][] = [];
  const guards: Guard[] = [];
  // Whether what an "if" does is tell of something wrong, rather than take one way or another.
  const reports = (node: Node): boolean => {
    if (node.type === 'IfStatement' || isFunction(node)) return false;
    if (node.type === 'ThrowStatement' || (node.type === 'ReturnStatement' && node.argument)) return true;
    if ((node.type === 'Literal' && typeof node.value === 'string') || node.type === 'TemplateLiteral') return true;
    return children(node).some(reports);
  };
  // A value of the form handed to a function of the source, as in a map of what is wrong with each:
  // { phone: phoneError(v.phone) ?? … }.
  const handsOn = (node: Node, key: string | undefined): boolean => {
    if (node.type === 'LogicalExpression') return node.operator !== '&&' && (handsOn(node.left, key) || handsOn(node.right, key));
    if (node.type !== 'CallExpression' || node.callee.type !== 'Identifier' || !prelude.has(node.callee.name)) return false;
    return node.arguments.some((item: Node) => item.type === 'MemberExpression' && !item.computed && item.object.type === 'Identifier' && HOLDERS.test(item.object.name) && item.property.name === key);
  };
  const judged = (unit: Constraint, node: Node | undefined, kind: Judge['kind']) => {
    // A function by its name is run as it stands.
    const target = node?.type === 'Identifier' && prelude.has(node.name) ? node : node && (isFunction(node) || kind === 'fails' || node.type === 'ConditionalExpression' || handsOn(node, unit.of)) ? node : undefined;
    if (!target) return;
    const made = judge(module, prelude, target, kind, blocks, guards);
    if (made) unit.judges.push(made);
  };
  const numberOf = (node: Node | undefined): number | undefined => {
    if (!node) return undefined;
    if (node.type === 'Literal') return typeof node.value === 'number' ? node.value : undefined;
    if (isThisYear(node)) return new Date().getFullYear();
    if (node.type === 'UnaryExpression' && node.operator === '-') return numberOf(node.argument) === undefined ? undefined : -numberOf(node.argument)!;
    return node.type === 'Identifier' && constants.has(node.name) ? numberOf(constants.get(node.name)) : undefined;
  };
  const stringOf = (node: Node | undefined): string | undefined => {
    if (!node) return undefined;
    if (node.type === 'Literal') return typeof node.value === 'string' ? node.value : undefined;
    if (node.type === 'Identifier') return constants.has(node.name) ? stringOf(constants.get(node.name)) : undefined;
    if (node.type === 'TemplateLiteral') {
      const parts = node.expressions.map((part: Node) => numberOf(part) ?? stringOf(part));
      if (parts.includes(undefined)) return undefined;
      return node.quasis.map((quasi: Node, index: number) => `${quasi.value.cooked}${parts[index] ?? ''}`).join('');
    }
    return undefined;
  };
  const isLength = (node: Node) => node?.type === 'MemberExpression' && node.property.name === 'length';
  // A chain of calls, such as a schema's, that is about text.
  const ofText = (node: Node): boolean =>
    node.type === 'CallExpression' ? ofText(node.callee) : node.type === 'MemberExpression' ? ['string', 'text'].includes(node.property.name) || ofText(node.object) : false;

  // What a schema kept under a name asks, for the fields that are given it.
  const kept = new Map<string, Constraint>();
  const visit = (node: Node, unit: Constraint) => {
    let inner = unit;
    const key = node.type === 'Property' && !node.computed ? (node.key.name ?? (typeof node.key.value === 'string' ? node.key.value : undefined)) : undefined;
    const opens = (key !== undefined && !PARTS.has(key)) || node.type === 'IfStatement' || node.type === 'ExpressionStatement' || node.type === 'SwitchCase';
    if (opens) {
      inner = empty();
      if (key !== undefined) {
        inner.keys.push(key);
        inner.of = key;
      }
      // errors.name = …
      const target = node.type === 'ExpressionStatement' && node.expression.type === 'AssignmentExpression' ? node.expression.left : undefined;
      if (target?.type === 'MemberExpression' && !target.computed) {
        inner.keys.push(target.property.name);
        inner.of = target.property.name;
      }
    }
    // What holds the checks of one field, as markup: <Item name="code" rules={…}>.
    if (node.type === 'JSXElement') {
      const attributes: Node[] = node.openingElement.attributes.filter((attribute: Node) => attribute.type === 'JSXAttribute');
      const named = stringOf(attributes.find((attribute) => attribute.name.name === 'name')?.value ?? undefined);
      if (named && attributes.some((attribute) => attribute.name.name === 'rules' || attribute.name.name === 'label')) {
        inner = empty();
        inner.keys.push(named);
        inner.of = named;
        const written = (element: Node): string | undefined => {
          for (const attribute of element.openingElement?.attributes ?? []) {
            const text = /^(format|valueFormat|dateFormat)$/.test(attribute.name?.name ?? '') ? stringOf(attribute.value?.expression ?? attribute.value) : undefined;
            if (text && /^[dmy]{1,4}([/. -][dmy]{1,4}){2}$/i.test(text)) return text;
          }
          return (element.children ?? []).map(written).find((found: string | undefined) => found !== undefined);
        };
        const format = written(node);
        if (format) inner.written = format;
      }
    }
    const validity = node.type === 'JSXElement' ? ownValidity(node, stringOf) : undefined;
    if (validity && prelude.has(validity.asked.name)) {
      const own = { ...empty(), keys: [validity.key], of: validity.key };
      judged(own, validity.asked, 'rule');
      if (own.judges.length) rules.push({ ...own, patterns: own.judges.flatMap((item) => item.patterns), file: module.file });
    }
    const chained = node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init?.type === 'CallExpression' && node.init.callee.type === 'MemberExpression';
    if (chained) inner = empty();
    const used = node.type === 'Property' && node.value?.type === 'Identifier' ? kept.get(node.value.name) : undefined;
    if (used && key !== undefined) rules.push({ ...used, keys: [key], of: key, file: module.file });
    if (node.type === 'BlockStatement') blocks.push(node.body);
    if (node.type === 'Literal' && typeof node.value === 'string') strings.add(normalise(node.value));
    if (node.type === 'JSXText' && node.value.trim()) strings.add(normalise(node.value.trim()));
    if (key !== undefined && (key === 'validator' || !PARTS.has(key)) && node.value) judged(inner, node.value, 'rule');
    if (node.type === 'IfStatement' && reports(node.consequent)) judged(inner, node.test, 'fails');
    // What a button or a step waits for, as conditions that must all hold.
    for (const each of waitedFor(node)) {
      const made = judge(module, prelude, each, 'holds', blocks, guards);
      if (made?.reads?.length) rules.push({ ...empty(), keys: made.reads, patterns: made.patterns, judges: [made], file: module.file });
    }
    // …(test && { name: 'message' })
    if (node.type === 'LogicalExpression' && node.operator === '&&' && node.right.type === 'ObjectExpression') {
      for (const property of node.right.properties) {
        const name = property.key?.name;
        if (!name) continue;
        const own = { ...empty(), keys: [name], of: name, messages: stringOf(property.value) ? [stringOf(property.value)!] : [] };
        judged(own, node.left, 'fails');
        if (own.judges.length) rules.push({ ...own, file: module.file });
      }
    }
    if (node.type === 'Literal' && node.regex) inner.patterns.push({ source: node.regex.pattern, flags: node.regex.flags });
    else if (node.type === 'Literal' && typeof node.value === 'string' && /\s|[^\x00-\x7f]/.test(node.value) && node.value.length >= 4) inner.messages.push(node.value);
    else if (node.type === 'TemplateLiteral') {
      const longest = node.quasis.map((quasi: Node) => String(quasi.value.cooked ?? '')).sort((a: string, b: string) => b.length - a.length)[0] ?? '';
      if (longest.trim().length >= 8) inner.messages.push(longest.trim());
    } else if (node.type === 'Identifier' && constants.get(node.name)?.regex) {
      const { pattern, flags } = constants.get(node.name)!.regex;
      inner.patterns.push({ source: pattern, flags });
    } else if (node.type === 'NewExpression' && node.callee.name === 'RegExp') {
      const source = stringOf(node.arguments[0]);
      if (source !== undefined) inner.patterns.push({ source, flags: stringOf(node.arguments[1]) ?? '' });
    } else if (node.type === 'BinaryExpression' && COMPARISONS.has(node.operator)) {
      for (const [side, other] of [[node.left, node.right], [node.right, node.left]]) {
        const number = numberOf(side);
        if (number !== undefined) (isLength(other) ? inner.lengths : inner.numbers).push(number);
        const text = stringOf(side);
        if (text) inner.texts.push(text);
        if (other?.type === 'Identifier') inner.keys.push(other.name);
      }
    } else if (node.type === 'MemberExpression' && !node.computed && node.object.type === 'Identifier' && HOLDERS.test(node.object.name)) {
      inner.keys.push(node.property.name);
    } else if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
      const method: string = node.callee.property.name ?? '';
      if (method === 'refine' || method === 'superRefine') judged(inner, node.arguments[0], 'holds');
      // What cuts a value up or cleans it says nothing of what it must be.
      if (/^(split|replace|replaceAll)$/.test(method)) {
        visit(node.callee, inner);
        for (const argument of node.arguments.slice(1)) visit(argument, inner);
        if (inner !== unit) close(inner, unit);
        return;
      }
      const number = numberOf(node.arguments[0]);
      if (/^(min|max|gte|lte|gt|lt|length|multipleOf|step)$/.test(method) && number !== undefined) {
        (method === 'length' || ofText(node.callee.object) ? inner.lengths : inner.numbers).push(number);
      } else if (/^(email|url|uuid|datetime|date|ip|emoji|cuid)$/.test(method)) inner.formats.push(method);
      else if (/^(startsWith|endsWith|includes)$/.test(method)) {
        const text = stringOf(node.arguments[0]);
        if (text) inner.texts.push(text);
      } else if (/^(enum|oneOf|literal|includes)$/.test(method)) {
        const list = node.arguments[0]?.type === 'ArrayExpression' ? node.arguments[0].elements : [node.arguments[0]];
        inner.texts.push(...list.flatMap((item: Node) => stringOf(item) ?? []));
      }
    } else if (node.type === 'Property' && key !== undefined && PARTS.has(key)) {
      const value = node.value.type === 'ObjectExpression' ? node.value.properties.find((item: Node) => item.key?.name === 'value')?.value : node.value;
      const number = numberOf(value);
      if (number !== undefined && /^(minLength|maxLength|length)$/.test(key)) inner.lengths.push(number);
      else if (number !== undefined && /^(min|max)$/.test(key)) inner.numbers.push(number);
    } else if (node.type === 'JSXElement') note(node, labels, stringOf);

    for (const child of children(node)) {
      const guarded = node.type === 'IfStatement' && child !== node.test;
      if (guarded) guards.push({ test: node.test, negate: child === node.alternate });
      visit(child, inner);
      if (guarded) guards.pop();
    }
    if (node.type === 'BlockStatement') blocks.pop();
    if (chained && says(inner)) kept.set(node.id.name, inner);
    if (inner !== unit) close(inner, unit);
  };
  const close = (inner: Constraint, outer: Constraint) => {
    // A test is also about what it reads.
    const reads = inner.judges.flatMap((item) => (item.kind === 'fails' ? (item.reads ?? []) : []));
    if (says(inner)) rules.push({ ...inner, keys: [...new Set([...inner.keys, ...reads])], file: module.file });
    // What it says belongs to the checks around it.
    else outer.messages.push(...inner.messages);
  };
  visit(module.program, empty());

  // Fields made by a function of this module, each call saying what one is called and which value it is.
  const makers = new Map<string, { label: number; key: number }>();
  const look = (node: Node) => {
    const [name, made] = node.type === 'VariableDeclarator' && node.init && isFunction(node.init) ? [node.id.name, node.init] : node.type === 'FunctionDeclaration' ? [node.id?.name, node] : [undefined, undefined];
    if (name && made && hasMarkup(made)) {
      const found = maker(made);
      if (found) makers.set(name, found);
    }
    for (const child of children(node)) look(child);
  };
  look(module.program);
  const call = (node: Node) => {
    const known = node.type === 'CallExpression' && node.callee.type === 'Identifier' ? makers.get(node.callee.name) : undefined;
    if (known) {
      const text = stringOf(node.arguments[known.label]);
      const key = stringOf(node.arguments[known.key]);
      if (text && key) labels.set(normalise(text), [...new Set([...(labels.get(normalise(text)) ?? []), key])]);
    }
    for (const child of children(node)) call(child);
  };
  if (makers.size) call(module.program);
}

// Which parameters of a function that makes a field say its label and which value it holds: the one
// given as a label, and the one the values are read or set by.
function maker(made: Node): { label: number; key: number } | undefined {
  const names: (string | undefined)[] = made.params.map((param: Node) => (param.type === 'Identifier' ? param.name : undefined));
  let label = -1;
  let key = -1;
  const at = (node: Node | undefined) => (node?.type === 'Identifier' ? names.indexOf(node.name) : -1);
  const inside = (node: Node) => {
    if (node.type === 'JSXAttribute' && LABELS.includes(node.name.name)) label = Math.max(label, at(node.value?.expression));
    else if (node.type === 'JSXAttribute' && /^(name|id)$/.test(node.name.name)) key = Math.max(key, at(node.value?.expression));
    else if ((node.type === 'MemberExpression' || node.type === 'Property') && node.computed) key = Math.max(key, at(node.type === 'Property' ? node.key : node.property));
    for (const child of children(node)) inside(child);
  };
  inside(made.body);
  return label >= 0 && key >= 0 && label !== key ? { label, key } : undefined;
}

// What a box says of its own validity, asked of a function of the source, is a check of its value.
function ownValidity(element: Node, stringOf: (node: Node | undefined) => string | undefined) {
  const attributes: Node[] = element.openingElement.attributes.filter((attribute: Node) => attribute.type === 'JSXAttribute');
  const named = (name: string) => stringOf(attributes.find((attribute) => attribute.name.name === name)?.value ?? undefined);
  const key = named('name') ?? named('id');
  let asked: Node | undefined;
  const inside = (node: Node) => {
    if (node.type === 'CallExpression' && node.callee.property?.name === 'setCustomValidity') {
      const argument = node.arguments[0];
      if (argument?.type === 'CallExpression' && argument.callee.type === 'Identifier') asked = argument.callee;
    }
    for (const child of children(node)) inside(child);
  };
  for (const attribute of attributes) inside(attribute);
  return key && asked ? { key, asked } : undefined;
}

// The names that the value of a control goes by, read off the control, or off what it wraps where it
// is only given a label.
function note(element: Node, labels: Map<string, string[]>, stringOf: (node: Node | undefined) => string | undefined) {
  const texts: string[] = [];
  const keys: string[] = [];
  const keyIn = (node: Node | undefined, any = false) => {
    if (!node) return;
    if (node.type === 'ChainExpression') return keyIn(node.expression, any);
    // getInputProps('name'), register('name'), values.name
    if (node.type === 'CallExpression') {
      const first = stringOf(node.arguments[0]);
      if (first && /^[\w.]+$/.test(first)) keys.push(first.split('.').at(-1)!);
    } else if (node.type === 'MemberExpression' && !node.computed && node.object.type === 'Identifier' && (any || HOLDERS.test(node.object.name))) keys.push(node.property.name);
    else if (node.type === 'MemberExpression' && !node.computed && node.property.name === 'message') keyIn(node.object, any);
    else if (node.type === 'Identifier' && any) keys.push(node.name);
  };
  const read = (opening: Node, own: boolean) => {
    for (const attribute of opening.attributes) {
      if (attribute.type === 'JSXSpreadAttribute') keyIn(attribute.argument);
      else {
        const name: string = attribute.name.name;
        const value = attribute.value?.type === 'JSXExpressionContainer' ? attribute.value.expression : attribute.value;
        const text = stringOf(value);
        // A label that is one of two, by what was chosen before.
        const either = value?.type === 'ConditionalExpression' ? [stringOf(value.consequent), stringOf(value.alternate)].flatMap((item) => item ?? []) : [];
        if (own && LABELS.includes(name) && either.length) texts.push(...either);
        if (own && LABELS.includes(name) && text) texts.push(text);
        else if ((name === 'name' || name === 'id' || name === 'htmlFor') && text) keys.push(text);
        else if (name === 'value' || name === 'checked' || name === 'error') keyIn(value, true);
      }
    }
  };
  read(element.openingElement, true);
  // <label htmlFor="code">Code</label>
  if (element.openingElement.name?.name === 'label' && keys.length) {
    const own = element.children.flatMap((child: Node) => (child.type === 'JSXText' ? child.value.trim() : [])).join(' ').trim();
    if (own) texts.push(own);
  }
  if (texts.length && !keys.length) {
    const inside = (node: Node) => {
      if (node.type === 'JSXOpeningElement') read(node, false);
      for (const child of children(node)) inside(child);
    };
    for (const child of element.children) inside(child);
    // What wraps several controls, such as a form with a title, names none of them.
    if (new Set(keys).size > 1) return;
  }
  for (const text of texts) {
    const key = normalise(text);
    if (keys.length) labels.set(key, [...new Set([...(labels.get(key) ?? []), ...keys])]);
  }
}
