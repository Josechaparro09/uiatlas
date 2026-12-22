// Finds the controls written in a set of modules, following element and control factories and
// components that forward their props to a native control.
import { readFileSync, statSync } from 'node:fs';
import type { Kind } from '../kinds.ts';
import { resolveImport } from './files.ts';
import { parseMarkup } from './markup.ts';
import { markupControls } from './markup-controls.ts';
import { entriesOf, itemParameter, itemValues, valueOf, withOptions, type Values } from './lists.ts';
import { element, literal, nativeKind, type Element, type Part } from './model.ts';
import { children, isFunction, readModule, type Definition, type Module, type Node } from './module.ts';
import { firstText, fromCall, fromJsx, setProperty } from './elements.ts';
import { componentLookup, forwardsProps, functionLookup, instantiate, type Template } from './templates.ts';
import { partsOf, propertiesOf, source } from './values.ts';

export interface Found {
  kind: Kind;
  el: Element;
  label: Part[] | undefined;
  file: string;
  offset: number;
  conditions: string[];
  repeated: boolean;
  // The definition the control is written in, and the id that a label may point at.
  scope: string;
  // The variable the element is kept in, when it is added to the page separately.
  variable?: string | undefined;
}

const WELL_KNOWN: Record<string, Kind> = {
  Button: 'button',
  IconButton: 'button',
  Link: 'link',
  NavLink: 'link',
  Input: 'textbox',
  TextField: 'textbox',
  Textarea: 'textbox',
  TextArea: 'textbox',
  Select: 'combobox',
  Combobox: 'combobox',
  Checkbox: 'checkbox',
  Switch: 'checkbox',
  Toggle: 'checkbox',
  MenuItem: 'menuitem',
  DropdownMenuItem: 'menuitem',
  DatePicker: 'date',
  TabsTrigger: 'other',
  RadioGroupItem: 'other',
  ToggleGroupItem: 'button',
  AccordionTrigger: 'button',
  CollapsibleTrigger: 'button',
  DialogTrigger: 'button',
  DialogClose: 'button',
  AlertDialogTrigger: 'button',
  AlertDialogAction: 'button',
  AlertDialogCancel: 'button',
  SheetTrigger: 'button',
  SheetClose: 'button',
  DrawerTrigger: 'button',
  DrawerClose: 'button',
  PopoverTrigger: 'button',
  PopoverClose: 'button',
  DropdownMenuTrigger: 'button',
  DropdownMenuCheckboxItem: 'menuitem',
  DropdownMenuRadioItem: 'menuitem',
  DropdownMenuSubTrigger: 'menuitem',
  ContextMenuItem: 'menuitem',
  MenubarTrigger: 'menuitem',
  MenubarItem: 'menuitem',
};

// Libraries also export their parts as members: TabsPrimitive.Trigger, Tabs.Trigger.
const wellKnown = (tag: string): Kind | undefined => {
  const [head, member] = tag.split('.') as [string, string?];
  const name = [tag.split('.').at(-1)!, `${head.replace(/Primitive$/, '')}${member ?? ''}`].find((n) => Object.hasOwn(WELL_KNOWN, n));
  return name ? WELL_KNOWN[name] : undefined;
};

const MARKUP = /<(button|a|input|select|textarea|summary)[\s/>]|<[a-z]+\s[^<>]*\b(role|onclick)=/i;
const REPEATERS = new Set(['map', 'forEach', 'flatMap']);
const LOOPS = new Set(['ForStatement', 'ForOfStatement', 'ForInStatement', 'WhileStatement', 'DoWhileStatement']);

interface Context {
  module: Module;
  conditions: string[];
  repeated: boolean;
  scope: string;
  // The nearest function or program body: where later changes to a created element are looked for.
  body: Node;
  label: Part[] | undefined;
  values: Values;
}

export function analyze(modules: Map<string, Module>, roots: string[], components: Record<string, Kind>) {
  const files = new Set(modules.keys());
  const elementFactories = new Map<string, number>();
  const controlFactories = new Map<string, Template>();
  const componentTemplates = new Map<string, Template>();
  const used = new Set<string>();
  const labelMakers = new Set<string>();
  // "file|variable" -> where the variable is passed on, and under which conditions.
  const uses = new Map<string, { offset: number; conditions: string[] }[]>();
  // "file|variable" -> the label it was given by being passed along with one.
  const variableLabels = new Map<string, Part[]>();

  function lookup(module: Module, name: string, seen = new Set<string>()): Definition | undefined {
    const [head, member] = name.split('.') as [string, string?];
    const imported = module.imports.get(head);
    if (!imported) return member ? undefined : module.definitions.get(head);
    const target = resolveImport(imported.from, module.file, files, roots);
    const wanted = imported.name === '*' ? member : member ? undefined : imported.name;
    return target && wanted ? exported(modules.get(target)!, wanted, seen) : undefined;
  }

  function exported(module: Module, name: string, seen: Set<string>): Definition | undefined {
    if (seen.has(`${module.file}#${name}`)) return undefined;
    seen.add(`${module.file}#${name}`);
    const entry = module.exports.get(name);
    const follow = (from: string, wanted: string) => {
      const target = resolveImport(from, module.file, files, roots);
      return target ? exported(modules.get(target)!, wanted, seen) : undefined;
    };
    if (entry?.from) return follow(entry.from, entry.name!);
    if (entry?.local) return lookup(module, entry.local, seen);
    for (const from of module.reexportAll) {
      const found = follow(from, name);
      if (found) return found;
    }
    return undefined;
  }

  const calleeName = (node: Node): string | undefined => {
    const callee = node.callee;
    if (callee.type === 'Identifier') return callee.name;
    if (callee.type === 'MemberExpression' && !callee.computed && callee.object.type === 'Identifier') {
      return `${callee.object.name}.${callee.property.name}`;
    }
    return undefined;
  };
  const isCreateElement = (node: Node) => node.callee.type === 'MemberExpression' && node.callee.property.name === 'createElement';

  // Which argument of this call is the tag of the element it creates, if it creates one.
  function tagArgument(module: Module, node: Node): number | undefined {
    if (isCreateElement(node)) return 0;
    const name = calleeName(node);
    const definition = name ? lookup(module, name) : undefined;
    return definition && elementFactories.get(definition.id);
  }

  function createsElement(module: Module, node: Node): boolean {
    if (tagArgument(module, node) !== undefined) return true;
    const name = calleeName(node);
    const definition = name ? lookup(module, name) : undefined;
    return !!definition && controlFactories.has(definition.id);
  }

  interface Creation {
    el: Element;
    label?: Part[] | undefined;
    // The factory that made it, and the variable it is kept in.
    site?: string;
    variable?: string | undefined;
  }

  // The element a call creates, with what is done to it afterwards.
  function created(module: Module, node: Node, body: Node): Creation | undefined {
    const index = tagArgument(module, node);
    const name = calleeName(node);
    let result: Creation | undefined;
    if (index !== undefined) {
      const tag = literal(partsOf(node.arguments[index], module.code));
      if (!tag) return undefined;
      const rest = node.arguments.filter((_: Node, position: number) => position !== index);
      const args = isCreateElement(node) ? [] : rest;
      result = { el: fromCall(tag, args, module.code, (inner) => createsElement(module, inner)) };
    } else {
      const definition = name ? lookup(module, name) : undefined;
      const template = definition && controlFactories.get(definition.id);
      if (!template) return undefined;
      const filled = instantiate(template, functionLookup(definition, node.arguments, module.code));
      result = { el: filled.el, label: filled.label, site: definition.id };
    }
    const variable = variableOf(body, node);
    if (variable) applyChanges(module, body, variable, result.el);
    return { ...result, variable };
  }

  function variableOf(body: Node, call: Node): string | undefined {
    let found: string | undefined;
    const visit = (node: Node) => {
      if (node.type === 'VariableDeclarator' && node.init === call) found = node.id.name;
      else if (node.type === 'AssignmentExpression' && node.right === call && node.left.type === 'Identifier') found = node.left.name;
      else if (node.start <= call.start && node.end >= call.end) children(node).forEach(visit);
    };
    visit(body);
    return found;
  }

  function applyChanges(module: Module, body: Node, variable: string, el: Element) {
    const { code } = module;
    const isVariable = (node: Node | undefined) => node?.type === 'Identifier' && node.name === variable;
    const visit = (node: Node) => {
      if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && isVariable(node.left.object)) {
        setProperty(el, node.left.property.name, node.right, code);
      } else if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression') {
        const method = node.callee.property.name;
        const [first, second] = node.arguments;
        if (isVariable(node.callee.object)) {
          if (method === 'setAttribute' && second) setProperty(el, String(first.value), second, code);
          else if (method === 'addEventListener' && /^(click|mousedown|pointerdown|dblclick)$/.test(first?.value)) el.clickable = true;
          else if (method === 'append') {
            el.text.push(...node.arguments.filter((arg: Node) => ['Literal', 'TemplateLiteral'].includes(arg.type)).flatMap((arg: Node) => partsOf(arg, code)));
          }
        } else if (method === 'assign' && node.callee.object.name === 'Object' && isVariable(first) && second?.type === 'ObjectExpression') {
          for (const [name, value] of propertiesOf(second)) setProperty(el, name, value, code);
        }
      }
      children(node).forEach(visit);
    };
    visit(body);
  }

  const isElementVariable = (module: Module, name: string) => {
    let found = false;
    const visit = (node: Node) => {
      if (node.type === 'VariableDeclarator' && node.id.name === name && node.init?.type === 'CallExpression') {
        found ||= createsElement(module, node.init);
      }
      if (!found) children(node).forEach(visit);
    };
    visit(module.program);
    return found;
  };

  // A call that puts a text next to elements, in a label or in a helper that makes one, labels them.
  function labelArguments(module: Module, node: Node): Part[] | undefined {
    const args: Node[] = node.arguments.flatMap((arg: Node) => (arg.type === 'ArrayExpression' ? arg.elements : [arg]));
    const variables = args.filter((arg) => arg?.type === 'Identifier' && isElementVariable(module, arg.name));
    const texts = args.slice(tagArgument(module, node) === undefined ? 0 : 1).filter((arg) => arg && !variables.includes(arg));
    const text = firstText(texts, module.code);
    if (text) for (const variable of variables) variableLabels.set(`${module.file}|${variable.name}`, text);
    return text;
  }

  function makesLabel(module: Module, definition: Definition): boolean {
    const visit = (node: Node): boolean => {
      if (node.type === 'CallExpression') {
        const index = tagArgument(module, node);
        if (index !== undefined && node.arguments[index]?.value === 'label') return true;
      }
      return children(node).some(visit);
    };
    return visit(definition.body);
  }

  // What a function gives back, seen through variables.
  function returned(definition: Definition): Node[] {
    if (definition.body.type !== 'BlockStatement') return [definition.body];
    const values: Node[] = [];
    const declared = new Map<string, Node>();
    const visit = (node: Node) => {
      if (isFunction(node)) return;
      if (node.type === 'VariableDeclarator' && node.init) declared.set(node.id.name, node.init);
      if (node.type === 'ReturnStatement' && node.argument) values.push(node.argument);
      children(node).forEach(visit);
    };
    visit(definition.body);
    return values.map((value) => (value.type === 'Identifier' ? (declared.get(value.name) ?? value) : value));
  }

  function findElementFactory(module: Module, definition: Definition): number | undefined {
    const params = definition.params.map((param) => (param.type === 'AssignmentPattern' ? param.left.name : param.name));
    let found: number | undefined;
    const visit = (node: Node) => {
      if (node.type === 'CallExpression') {
        const index = tagArgument(module, node);
        let tag: Node | undefined = index === undefined ? undefined : node.arguments[index];
        while (tag?.type === 'TSAsExpression' || tag?.type === 'TSNonNullExpression') tag = tag.expression;
        const position = tag?.type === 'Identifier' ? params.indexOf(tag.name) : -1;
        if (position >= 0) found = position;
      }
      children(node).forEach(visit);
    };
    visit(definition.body);
    return found;
  }

  function findControlFactory(module: Module, definition: Definition): Template | undefined {
    for (const value of returned(definition)) {
      if (value.type !== 'CallExpression') continue;
      const result = created(module, value, definition.body);
      const kind = result && nativeKind(result.el);
      if (!result || !kind) continue;
      return { kind, el: result.el, label: result.label, site: `${module.file}:${value.start}` };
    }
    return undefined;
  }

  // A helper with one control that is named by what the helper is given, such as a labelled field.
  function findFunctionTemplate(module: Module, definition: Definition): Template | undefined {
    const controls: Template[] = [];
    const visit = (node: Node, label: Part[] | undefined) => {
      if (node.type === 'CallExpression') {
        const result = created(module, node, definition.body);
        const kind = result && nativeKind(result.el);
        if (result && kind) controls.push({ kind, el: result.el, label: result.label ?? label, site: `${module.file}:${node.start}` });
        if (result?.el.tag === 'label') label = result.el.text;
      }
      for (const child of children(node)) visit(child, label);
    };
    visit(definition.body, undefined);
    if (controls.length !== 1) return undefined;
    const template = controls[0]!;
    const params = definition.params.flatMap((param) => (param.type === 'Identifier' ? [param.name as string] : []));
    const texts = [template.label, template.el.text, template.el.attrs.get('aria-label'), template.el.attrs.get('placeholder')];
    return texts.some((parts) => parts?.some((part) => typeof part !== 'string' && params.includes(part.expr))) ? template : undefined;
  }

  // The control a JSX element stands for, whether it is native or a component.
  function jsxControl(module: Module, node: Node): { kind: Kind; el: Element; label?: Part[] | undefined; template?: string } | undefined {
    const el = fromJsx(node, module.code);
    if (/^[a-z][^.]*$/.test(el.tag)) {
      const kind = components[el.tag] ?? nativeKind(el);
      return kind ? { kind, el } : undefined;
    }
    // With "asChild" the element inside takes the place of the component.
    if (el.attrs.has('asChild') && literal(el.attrs.get('asChild')) !== 'false') {
      const inside = children(node).filter((child) => child.type === 'JSXElement');
      if (inside.some((child) => jsxControl(module, child))) return undefined;
    }
    const short = el.tag.split('.').at(-1)!;
    const definition = lookup(module, el.tag);
    const template = definition && componentTemplates.get(definition.id);
    if (template) {
      const filled = instantiate(template, componentLookup(definition, el.attrs, el.text));
      const merged = template.el.spread ? new Map([...filled.el.attrs, ...el.attrs]) : filled.el.attrs;
      const text = template.el.spread && filled.el.text.length === 0 ? el.text : filled.el.text;
      // Props such as "label" name the control even when the component renders them elsewhere.
      for (const name of ['aria-label', 'label', 'title', 'placeholder']) {
        const value = el.attrs.get(name);
        if (value && !merged.has(name)) merged.set(name, value);
      }
      const result = { ...filled.el, attrs: merged, text, clickable: el.clickable || filled.el.clickable };
      return { kind: components[short] ?? template.kind, el: result, label: filled.label, template: definition.id };
    }
    const known = components[el.tag] ?? components[short] ?? wellKnown(el.tag);
    if (known) return { kind: known, el };
    // A component that shows its own controls answers for its handler; any other one is the control.
    return el.clickable && !(definition && showsControls(definition)) ? { kind: 'button', el } : undefined;
  }

  function showsControls(definition: Definition): boolean {
    const module = [...modules.values()].find((candidate) => candidate.definitions.get(definition.name) === definition)!;
    const search = (node: Node): boolean => {
      if (node.type === 'JSXElement') {
        const el = fromJsx(node, module.code);
        if (nativeKind(el) || wellKnown(el.tag) || (el.clickable && /^[A-Z]/.test(el.tag))) return true;
      }
      return children(node).some(search);
    };
    return search(definition.body);
  }

  function findComponentTemplate(module: Module, definition: Definition): Template | undefined {
    if (!/^[A-Z]/.test(definition.name)) return undefined;
    const controls: { node: Node; kind: Kind; el: Element; label: Part[] | undefined }[] = [];
    const labels = new Map<string, Part[]>();
    const visit = (node: Node, label: Part[] | undefined) => {
      if (node.type === 'JSXElement') {
        const el = fromJsx(node, module.code);
        if (el.tag === 'label' || el.tag === 'Label') {
          label = el.text;
          const target = el.attrs.get('for');
          if (target) labels.set(JSON.stringify(target), el.text);
        }
        const control = jsxControl(module, node);
        if (control) controls.push({ node, kind: control.kind, el: control.el, label: control.label ?? label });
      }
      for (const child of children(node)) visit(child, label);
    };
    visit(definition.body, undefined);
    if (controls.length !== 1) return undefined;
    const { node, kind, el, label } = controls[0]!;
    const id = el.attrs.get('id');
    const template = { kind, el, label: label ?? (id && labels.get(JSON.stringify(id))), site: `${module.file}:${node.start}` };
    return forwardsProps(definition, template) ? template : undefined;
  }

  // Factories and components may build on each other, so look until nothing new turns up.
  for (let round = 0, changed = true; changed && round < 5; round++) {
    changed = false;
    for (const module of modules.values()) {
      for (const definition of module.definitions.values()) {
        const { id } = definition;
        if (elementFactories.has(id) || controlFactories.has(id) || componentTemplates.has(id)) continue;
        const index = findElementFactory(module, definition);
        if (index !== undefined) elementFactories.set(id, index);
        else {
          if (makesLabel(module, definition)) labelMakers.add(id);
          const factory = findControlFactory(module, definition) ?? findFunctionTemplate(module, definition);
          const component = factory ? undefined : findComponentTemplate(module, definition);
          if (factory) controlFactories.set(id, factory);
          else if (component) componentTemplates.set(id, component);
          else continue;
        }
        changed = true;
      }
    }
  }

  const found: Found[] = [];
  const labels = new Map<string, Part[]>();
  const labelKey = (scope: string, id: Part[]) => `${scope}|${JSON.stringify(id)}`;

  function walk(node: Node, context: Context) {
    const { module } = context;
    const passed = node.type === 'CallExpression' ? node.arguments : node.type === 'ArrayExpression' ? node.elements : [];
    for (const arg of passed as (Node | null)[]) {
      if (arg?.type !== 'Identifier') continue;
      const key = `${module.file}|${arg.name}`;
      uses.set(key, [...(uses.get(key) ?? []), { offset: arg.start, conditions: context.conditions }]);
    }
    const add = (kind: Kind, el: Element, label: Part[] | undefined, offset = node.start, extra: string[] = [], variable?: string) => {
      const { conditions, repeated, scope, values } = context;
      const filled: Element = {
        ...el,
        attrs: new Map([...el.attrs].map(([name, parts]) => [name, withOptions(parts, values)])),
        text: withOptions(el.text, values),
      };
      const named = label ?? context.label;
      found.push({
        kind,
        el: filled,
        label: named && withOptions(named, values),
        file: module.file,
        offset,
        conditions: [...conditions, ...extra],
        repeated,
        scope,
        variable,
      });
    };

    if (node.type === 'JSXElement') {
      const control = jsxControl(module, node);
      const tag = fromJsx(node, module.code);
      if (tag.tag === 'label' || tag.tag === 'Label') {
        const target = tag.attrs.get('for');
        if (target) labels.set(labelKey(context.scope, target), tag.text);
        context = { ...context, label: tag.text };
      }
      if (control) {
        if (control.template) used.add(control.template);
        add(control.kind, control.el, control.label);
      }
    } else if (node.type === 'CallExpression') {
      const result = created(module, node, context.body);
      const name = calleeName(node);
      const definition = name ? lookup(module, name) : undefined;
      if (result?.el.tag === 'label' || (definition && labelMakers.has(definition.id))) labelArguments(module, node);
      if (result) {
        const kind = nativeKind(result.el);
        if (result.site) used.add(result.site);
        const target = result.el.attrs.get('for');
        if (result.el.tag === 'label') {
          if (target) labels.set(labelKey(context.scope, target), result.el.text);
          const text = firstText(node.arguments.slice(1), module.code);
          context = { ...context, label: text ?? result.el.text };
        }
        if (kind) {
          if (result.site && !literal(result.el.text)?.trim() && result.el.text.length === 0) {
            result.el.text = firstText(node.arguments, module.code) ?? [];
          }
          add(kind, result.el, result.label, node.start, [], result.variable);
        }
      } else if (name && Object.hasOwn(components, name)) {
        const el = element(name);
        el.text = firstText(node.arguments, module.code) ?? [];
        add(components[name]!, el, undefined);
      }
    } else if ((node.type === 'Literal' && typeof node.value === 'string') || node.type === 'TemplateLiteral') {
      const holes: Part[] = [];
      const markup =
        node.type === 'Literal'
          ? (node.value as string)
          : node.quasis
              .map((quasi: Node, index: number) => {
                const expression = node.expressions[index];
                if (!expression) return quasi.value.raw;
                holes.push({ expr: source(module.code, expression) });
                return `${quasi.value.raw}\u0001${holes.length - 1}\u0001`;
              })
              .join('');
      if (MARKUP.test(markup)) {
        for (const control of markupControls(parseMarkup(markup), components, holes)) {
          // Offsets inside the string are close enough to give the right line.
          add(control.kind, control.el, control.label, node.start + 1 + control.start, control.conditions);
        }
      }
    }

    const definition = [...module.definitions.values()].find((item) => item.node === node);
    if (definition) context = { ...context, scope: definition.id };
    if (isFunction(node)) context = { ...context, body: node.body };

    const under = (child: Node | null | undefined, condition?: string, repeated = false, values?: Values) => {
      if (!child) return;
      walk(child, {
        ...context,
        conditions: condition ? [...context.conditions, condition] : context.conditions,
        repeated: context.repeated || repeated,
        values: values ? new Map([...context.values, ...values]) : context.values,
      });
    };
    const text = (part: Node) => source(module.code, part);

    if (node.type === 'ConditionalExpression' || node.type === 'IfStatement') {
      under(node.test);
      under(node.consequent, text(node.test));
      under(node.alternate, `!(${text(node.test)})`);
    } else if (node.type === 'LogicalExpression' && node.operator !== '??') {
      under(node.left);
      under(node.right, node.operator === '&&' ? text(node.left) : `!(${text(node.left)})`);
    } else if (node.type === 'SwitchStatement') {
      under(node.discriminant);
      for (const branch of node.cases) {
        under(branch, branch.test ? `${text(node.discriminant)} === ${text(branch.test)}` : `no case of ${text(node.discriminant)}`);
      }
    } else if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && REPEATERS.has(node.callee.property.name)) {
      under(node.callee);
      const [callback] = node.arguments;
      const values = valuesFor(module, node.callee.object, itemParameter(callback));
      for (const arg of node.arguments) under(arg, undefined, true, values);
    } else if (node.type === 'ForOfStatement') {
      const item = node.left.declarations?.[0]?.id;
      under(node.right);
      under(node.body, undefined, true, valuesFor(module, node.right, item));
    } else {
      for (const child of children(node)) under(child, undefined, LOOPS.has(node.type));
    }
  }

  // Modules outside "source" are read only for the constant lists the source imports from them.
  const outside = new Map<string, Module>();
  const onDisk = { has: (path: string) => !path.includes('node_modules') && !!statSync(path, { throwIfNoEntry: false })?.isFile() };

  interface List {
    entries: Node[];
    module: Module;
  }

  // The list written out somewhere that an expression stands for, through variables and imports.
  function writtenList(module: Module, node: Node, seen: Set<string>): List | undefined {
    let imported: Module | undefined;
    const entries = entriesOf(node, (name) => {
      const key = `${module.file}|${name}`;
      if (seen.has(key)) return undefined;
      seen.add(key);
      const from = module.imports.get(name);
      if (!from) return valueOf(module, name);
      const home = moduleAt(module, from.from);
      const value = home && valueOf(home, from.name);
      const found = value && writtenList(home!, value, seen);
      if (!found) return undefined;
      imported = found.module;
      return { type: 'ArrayExpression', elements: found.entries, start: 0, end: 0 };
    });
    return entries && { entries, module: imported ?? module };
  }

  function moduleAt(module: Module, specifier: string): Module | undefined {
    const inside = resolveImport(specifier, module.file, files, roots);
    if (inside) return modules.get(inside);
    const target = specifier.startsWith('.') ? resolveImport(specifier, module.file, onDisk, roots) : undefined;
    if (!target) return undefined;
    const read = outside.get(target) ?? readModule(target, readFileSync(target, 'utf8'));
    outside.set(target, read);
    return read;
  }

  function valuesFor(module: Module, over: Node, item: Node | undefined): Values {
    const list = writtenList(module, over, new Set());
    return list ? itemValues(list.entries, item, list.module.code) : new Map();
  }

  for (const module of modules.values()) {
    const start = { conditions: [], repeated: false, scope: module.file, body: module.program, label: undefined, values: new Map() };
    walk(module.program, { module, ...start });
  }

  // An element made first and added later is shown only when it is added.
  function addedUnder(item: Found): string[] {
    const later = item.variable ? (uses.get(`${item.file}|${item.variable}`) ?? []).filter((use) => use.offset > item.offset) : [];
    const extra = later.map((use) => use.conditions.filter((condition) => !item.conditions.includes(condition)));
    return extra.length && extra.every((list) => list.length) ? extra[0]! : [];
  }

  // A control inside a template that is in use is listed where it is used instead.
  const templateSites = new Set(
    [...controlFactories, ...componentTemplates].filter(([id]) => used.has(id)).map(([, template]) => template.site),
  );
  return found
    .filter((item) => !templateSites.has(`${item.file}:${item.offset}`))
    .map((item) => {
      const id = item.el.attrs.get('id');
      const label = item.label ?? (id && labels.get(labelKey(item.scope, id))) ?? variableLabels.get(`${item.file}|${item.variable}`);
      return { ...item, label, conditions: [...item.conditions, ...addedUnder(item)] };
    });
}
