// Finds the controls written in a set of modules, following element and control factories and
// components that forward their props to a native control.
import { readFileSync, statSync } from 'node:fs';
import type { Kind } from '../kinds.ts';
import { resolveImport } from './files.ts';
import { parseMarkup } from './markup.ts';
import { markupControls } from './markup-controls.ts';
import { entriesOf, itemParameter, itemValues, valueOf, withOptions, type Values } from './lists.ts';
import { element, literal, nameOf, nativeKind, type Element, type Part, isLabelProp, isButtonTextProp, isNameKey } from './model.ts';
import { children, isFunction, readModule, type Definition, type Module, type Node } from './module.ts';
import { firstText, fromCall, fromJsx, jsxTag, setProperty } from './elements.ts';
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
  // Made from the list that was given to a component.
  expanded?: boolean;
  // Inside a dialog or a drawer.
  layered?: boolean | undefined;
  // The label of the wrapper around it, for a control that has no name of its own.
  wrapper?: Part[] | undefined;
  // What the code calls the field, for one whose name cannot be read.
  hint?: string | undefined;
  // A text given to a component of a library for one of its buttons, which may be listed already.
  restates?: boolean;
}

// A text the code gives as a name to something it shows only under a condition.
export interface Written {
  file: string;
  offset: number;
  conditions: string[];
  text: string;
}

// Components that show their content over the page.
const LAYERS = /(Dialog|Modal|Drawer|Sheet)(\.(Root|Content|Popup|Panel))?$/;
// Components that are a label for a field, or for the fields around it.
const LABELS = /(^|\.)(label|Label|InputLabel|FieldLabel)(\.Root)?$/;
// Signs, as drawn inside a box that is ticked, name nothing.
const signs = (parts: Part[]) => !/[\p{L}\p{N}]/u.test(literal(parts) ?? 'a');
// Fields that are named from outside; a button or a radio says what it is by itself.
export const LABELLED = new Set<Kind>(['textbox', 'combobox', 'date', 'checkbox']);

// The label a wrapper gives the fields in it: passed to it, or written as one of its parts.
function wrapperLabel(node: Node, code: string): Part[] | undefined {
  const el = fromJsx(node, code);
  const given = ['label', 'labelText', 'fieldLabel', 'legendText', 'legend'].map((name) => el.attrs.get(name)).find(Boolean);
  if (given) return given;
  for (const child of node.children) {
    if (child.type !== 'JSXElement') continue;
    const inner = fromJsx(child, code);
    if (LABELS.test(inner.tag) && !inner.attrs.has('for') && inner.text.length) return inner.text;
  }
  return undefined;
}

const WELL_KNOWN: Record<string, Kind> = {
  Button: 'button',
  IconButton: 'button',
  Link: 'link',
  NavLink: 'link',
  Input: 'textbox',
  TextField: 'textbox',
  TextInput: 'textbox',
  PasswordInput: 'textbox',
  InputPassword: 'textbox',
  NumberInput: 'textbox',
  InputNumber: 'textbox',
  FieldControl: 'textbox',
  Autocomplete: 'combobox',
  AutoComplete: 'combobox',
  ComboBox: 'combobox',
  ComboboxInput: 'combobox',
  ListboxButton: 'combobox',
  DateField: 'date',
  DateInput: 'date',
  DatePickerInput: 'date',
  Radio: 'other',
  Tab: 'other',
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
  // "Switch.Root" is the switch itself.
  const last = member === 'Root' ? head : tag.split('.').at(-1)!;
  const name = [last, `${head.replace(/Primitive$/, '')}${member ?? ''}`].find((n) => Object.hasOwn(WELL_KNOWN, n));
  if (name) return WELL_KNOWN[name];
  // Menus have entries of many names: OverflowMenuItem, ActionMenuItem.
  return /^[A-Z]\w*MenuItem$/.test(last) ? 'menuitem' : undefined;
};

// Routing libraries export names that UI libraries use for controls; only their links are controls.
const ROUTERS = /^(wouter|react-router(-dom)?|@reach\/router|@tanstack\/react-router|next\/router)$/;

// The list a combobox opens and the choices in it are part of that control, not controls of their own.
function withoutListParts<T extends { el: Element }>(controls: T[]): T[] {
  const part = ({ el }: T) => ['listbox', 'option'].includes(literal(el.attrs.get('role')) ?? '');
  const opener = (control: T) =>
    !part(control) && (literal(control.el.attrs.get('role')) === 'combobox' || literal(control.el.attrs.get('aria-haspopup')) === 'listbox');
  return controls.some(opener) ? controls.filter((control) => !part(control)) : controls;
}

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
  wrapper?: Part[] | undefined;
  layered?: boolean | undefined;
  hint?: string | undefined;
  // The group that says which field is its own.
  linked?: { id: string; label: Part[] };
  // Inside the list of a wizard's steps.
  steps?: boolean;
  choosing?: boolean;
  ownSelect?: boolean;
}

export function analyze(modules: Map<string, Module>, roots: string[], components: Record<string, Kind>, written: Written[] = []) {
  const files = new Set(modules.keys());
  const elementFactories = new Map<string, number>();
  const controlFactories = new Map<string, Template>();
  const componentTemplates = new Map<string, Template>();
  // Local functions that give back JSX with the text they are called with.
  const helpers = new Map<string, Template[]>();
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

  // An element kept in a variable that is only worked on, never handed to anything, is never on the
  // page: the usual way to start a download or open a file picker.
  function neverAttached(body: Node, variable: string, call: Node): boolean {
    let declared = false;
    let handed = false;
    const visit = (node: Node, parent: Node | undefined) => {
      if (node.type === 'VariableDeclarator' && node.id.name === variable && node.init === call) declared = true;
      if (node.type === 'Identifier' && node.name === variable) {
        const workedOn =
          (parent?.type === 'VariableDeclarator' && parent.id === node) ||
          (parent?.type === 'AssignmentExpression' && parent.left === node) ||
          (parent?.type === 'MemberExpression' && (parent.object === node || !parent.computed)) ||
          (parent?.type === 'Property' && parent.key === node && !parent.computed && !parent.shorthand) ||
          (parent?.type === 'CallExpression' && parent.arguments[0] === node && calleeName(parent) === 'Object.assign');
        if (!workedOn) handed = true;
      }
      // "element!" and "element as Type" are still the element itself.
      const wrapper = /^TS(NonNull|As|Satisfies)Expression$/.test(node.type);
      for (const child of children(node)) visit(child, wrapper ? parent : node);
    };
    visit(body, undefined);
    const exported =
      body.type === 'Program' &&
      body.body.some((node: Node) => node.type === 'ExportNamedDeclaration' && node.start <= call.start && node.end >= call.end);
    return declared && !handed && !exported;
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

  // A component that makes a control for each item of a list it is given.
  interface ListTemplate {
    prop: string;
    callback: Node;
    module: Module;
    scope: string;
  }
  const listTemplates = new Map<string, ListTemplate>();

  function findListTemplate(module: Module, definition: Definition): ListTemplate | undefined {
    const [props] = definition.params;
    if (!props) return undefined;
    // The name of the property behind each variable.
    const given = new Map<string, string>(
      props.type === 'ObjectPattern'
        ? props.properties.flatMap((property: Node) => (property.value?.type === 'Identifier' ? [[property.value.name, property.key.name]] : []))
        : [],
    );
    const makesControls = (node: Node): boolean => (node.type === 'JSXElement' && !!jsxControl(module, node)) || children(node).some(makesControls);
    let found: ListTemplate | undefined;
    const visit = (node: Node) => {
      if (found) return;
      const callee = node.type === 'CallExpression' && node.callee.type === 'MemberExpression' ? node.callee : undefined;
      if (callee && REPEATERS.has(callee.property.name)) {
        const over = callee.object;
        const prop =
          over.type === 'Identifier'
            ? given.get(over.name)
            : over.type === 'MemberExpression' && over.object.name === props.name
              ? (over.property.name as string)
              : undefined;
        const [callback] = node.arguments;
        if (prop && isFunction(callback) && makesControls(callback.body)) {
          found = { prop, callback, module, scope: definition.id };
          return;
        }
      }
      children(node).forEach(visit);
    };
    visit(definition.body);
    return found;
  }

  // The texts given as names in an element's attributes, also inside objects and constants: what a
  // library draws from them is named nowhere else.
  function namesGiven(module: Module, node: Node, conditions: string[]) {
    const seen = new Set<Node>();
    const say = (value: Node) => {
      // labelNext: () => 'Next month'
      const given = isFunction(value) && value.body.type !== 'BlockStatement' ? value.body : value;
      const text = literal(partsOf(given.type === 'JSXExpressionContainer' ? given.expression : given, module.code))?.trim();
      if (text && /\p{L}/u.test(text)) written.push({ file: module.file, offset: node.start, conditions, text });
    };
    const inside = (home: Module, value: Node, depth: number) => {
      if (!value || depth > 4 || seen.has(value)) return;
      seen.add(value);
      if (value.type === 'JSXExpressionContainer') inside(home, value.expression, depth);
      else if (value.type === 'ObjectExpression') {
        for (const [name, property] of propertiesOf(value)) {
          if (!isNameKey(name)) inside(home, property, depth + 1);
          else if (home === module) say(property);
          else {
            const text = literal(partsOf(isFunction(property) ? property.body : property, home.code))?.trim();
            if (text) written.push({ file: module.file, offset: node.start, conditions, text });
          }
        }
      } else if (value.type === 'ArrayExpression') value.elements.forEach((item: Node | null) => item && inside(home, item, depth + 1));
      else if (value.type === 'Identifier') {
        const from = home.imports.get(value.name);
        const other = from ? moduleAt(home, from.from) : home;
        const found = other && valueOf(other, from ? from.name : value.name);
        if (found) inside(other!, found, depth + 1);
      }
    };
    for (const attribute of node.openingElement.attributes) {
      if (attribute.type !== 'JSXAttribute' || !attribute.value) continue;
      if (isNameKey(jsxTag(attribute.name))) say(attribute.value);
      else if (attribute.value.type === 'JSXExpressionContainer') inside(module, attribute.value.expression, 0);
    }
  }

  // The controls a component makes from the list it is given here: one for each item written in the
  // code, or else one that says where they come from.
  function expandList(template: ListTemplate, node: Node, context: Context) {
    const attribute = node.openingElement.attributes.find((item: Node) => item.name?.name === template.prop);
    const expression = attribute?.value?.type === 'JSXExpressionContainer' ? attribute.value.expression : undefined;
    if (!expression) return;
    const list = writtenList(context.module, expression, new Set());
    const item = itemParameter(template.callback);
    const inside = (values: Values) => {
      const before = found.length;
      walk(template.callback.body, {
        ...context,
        module: template.module,
        scope: template.scope,
        body: template.callback.body,
        label: undefined,
        wrapper: undefined,
        values,
      });
      return found.splice(before);
    };
    const items = list?.entries.map((entry) => inside(itemValues([entry], item, list.module.code))) ?? [];
    // Where the list is written is what tells the items of two uses apart.
    const at = (control: Found, index: number) => ({ ...control, repeated: false, expanded: true, offset: control.offset + index / 1000 });
    if (items.some((controls) => controls.length)) {
      items.forEach((controls, index) => found.push(...controls.map((control) => at(control, index))));
    } else {
      const [first] = inside(new Map());
      if (!first) return;
      const label = [{ expr: `each of ${source(context.module.code, expression)}` }];
      found.push(at({ ...first, el: { ...first.el, attrs: new Map(), text: [] }, label, wrapper: undefined }, 0));
    }
    usedLists.add(template);
  }
  const usedLists = new Set<ListTemplate>();

  // "okText", or the same inside an object, as in footer={{ nextButtonText: 'Save' }}.
  function buttonTexts(node: Node, code: string): string[] {
    const given: [string, Node][] = node.openingElement.attributes.flatMap((attribute: Node) => {
      if (attribute.type !== 'JSXAttribute' || !attribute.value) return [];
      const value = attribute.value.type === 'JSXExpressionContainer' ? attribute.value.expression : attribute.value;
      return value.type === 'ObjectExpression' ? propertiesOf(value) : [[jsxTag(attribute.name), value] as [string, Node]];
    });
    return given.flatMap(([name, value]) => {
      const text = isButtonTextProp(name) ? literal(partsOf(value, code))?.trim() : undefined;
      return text ? [text] : [];
    });
  }

  // The label of a wrapper, for a field inside a component that has no name of its own.
  function wrapped(kind: Kind, el: Element, label: Part[] | undefined, wrapper: Part[] | undefined): Part[] | undefined {
    if (!wrapper) return label;
    // A label goes before a placeholder.
    const bare = { ...el, attrs: new Map(el.attrs), text: signs(el.text) ? [] : el.text };
    bare.attrs.delete('placeholder');
    const own = nameOf(kind, bare, label);
    const ticked = kind === 'other' && signs(el.text) && el.text.length > 0;
    return own.name === null && own.nameExpression === undefined && (LABELLED.has(kind) || ticked) ? wrapper : label;
  }

  // Whether there is a field or a button among what an element wraps.
  function wraps(module: Module, node: Node): boolean {
    return node.children?.some((child: Node) => {
      if (child.type !== 'JSXElement') return child.type === 'JSXFragment' && wraps(module, child);
      const inner = jsxControl(module, child);
      return (!!inner && inner.kind !== 'menuitem' && inner.kind !== 'other') || wraps(module, child);
    });
  }

  // A select shows what is chosen with a part of its own: what holds that part is the combobox.
  const showsChoice = (node: Node): boolean =>
    node.children?.some(
      (child: Node) =>
        child.type === 'JSXElement' && (/(^|\.)(SelectValue|Select\.Value|Value)$/.test(jsxTag(child.openingElement.name)) || showsChoice(child)),
    );

  // The control a JSX element stands for, whether it is native or a component.
  function jsxControl(module: Module, node: Node): { kind: Kind; el: Element; label?: Part[] | undefined; template?: string; choice?: boolean } | undefined {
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
    const listed = components[el.tag] ?? components[short];
    if (!listed && /(Button|Trigger)$/.test(el.tag) && showsChoice(node)) return { kind: 'combobox', el, choice: true };
    const definition = lookup(module, el.tag);
    const template = definition && componentTemplates.get(definition.id);
    if (template) {
      const filled = instantiate(template, componentLookup(definition, el.attrs, el.text));
      const merged = template.el.spread ? new Map([...filled.el.attrs, ...el.attrs]) : filled.el.attrs;
      const text = template.el.spread && filled.el.text.length === 0 ? el.text : filled.el.text;
      // Props such as "label" name the control even when the component renders them elsewhere.
      for (const name of ['aria-label', 'label', 'title', 'text', 'placeholder', 'data-guide', ...[...el.attrs.keys()].filter(isLabelProp)]) {
        const value = el.attrs.get(name);
        if (value && !merged.has(name)) merged.set(name, value);
      }
      const result = { ...filled.el, attrs: merged, text, clickable: el.clickable || filled.el.clickable };
      return { kind: components[short] ?? template.kind, el: result, label: filled.label, template: definition.id };
    }
    const from = module.imports.get(el.tag.split('.')[0]!)?.from;
    if (listed) return { kind: listed, el };
    // Libraries have many names for a select: FormSelect, NativeSelect, Form.Select.
    const known = from && ROUTERS.test(from) && !/Link$/.test(short) ? undefined : (wellKnown(el.tag) ?? (from && /Select$/.test(short) ? 'combobox' : undefined));
    // A component named like a control that holds fields or buttons is what goes around them.
    if (known) return wraps(module, node) ? undefined : { kind: known, el, label: wrapped(known, el, undefined, wrapperLabel(node, module.code)) };
    // A component of a library that says what to type in it, and takes what was typed, is a field.
    const typed = ['value', 'defaultValue', 'onChange', 'onValueChange', 'onChangeText'].some((name) => el.attrs.has(name));
    if (from && !definition && typed && el.attrs.has('placeholder') && !/Value$/.test(short) && !wraps(module, node)) return { kind: 'textbox', el };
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
    // Text with an id, which a control may say it is labelled by.
    const texts = new Map<string, Part[]>();
    const visit = (node: Node, label: Part[] | undefined, wrapper?: Part[]) => {
      if (node.type === 'JSXElement') {
        const el = fromJsx(node, module.code);
        const own = el.attrs.get('id');
        if (own) texts.set(JSON.stringify(own), el.text);
        if (el.tag === 'label' || el.tag === 'Label') {
          label = el.text;
          const target = el.attrs.get('for');
          if (target) labels.set(JSON.stringify(target), el.text);
        }
        const control = jsxControl(module, node);
        if (control) {
          controls.push({ node, kind: control.kind, el: control.el, label: wrapped(control.kind, control.el, control.label ?? label, wrapper) });
        } else wrapper = wrapperLabel(node, module.code) ?? wrapper;
      }
      for (const child of children(node)) visit(child, label, wrapper);
    };
    visit(definition.body, undefined);
    const own = withoutListParts(controls);
    if (own.length !== 1) return undefined;
    const { node, kind, el, label } = own[0]!;
    const id = el.attrs.get('id');
    const named = el.attrs.get('aria-labelledby');
    const said = (named && texts.get(JSON.stringify(named))) ?? label ?? (id && labels.get(JSON.stringify(id)));
    const template = { kind, el, label: said, site: `${module.file}:${node.start}` };
    return forwardsProps(definition, template) ? template : undefined;
  }

  function findHelper(module: Module, definition: Definition): Template[] | undefined {
    if (/^[A-Z]/.test(definition.name) || !returned(definition).some((value) => /^(JSX|Parenthesized)/.test(value.type))) return undefined;
    const params = definition.params.flatMap((param) => (param.type === 'Identifier' ? [param.name as string] : []));
    const usesParams = (parts: Part[] | undefined) => !!parts?.some((part) => typeof part !== 'string' && params.includes(part.expr));
    const controls: Template[] = [];
    // A label may sit next to its field and point at it, instead of around it.
    const labels = new Map<string, Part[]>();
    const visit = (node: Node, label: Part[] | undefined, wrapper: Part[] | undefined) => {
      if (node.type === 'JSXElement') {
        const el = fromJsx(node, module.code);
        if (el.tag === 'label' || el.tag === 'Label') {
          label = el.text;
          const target = el.attrs.get('for');
          if (target) labels.set(JSON.stringify(target), el.text);
        }
        const control = jsxControl(module, node);
        if (control) {
          const named = wrapped(control.kind, control.el, control.label ?? label, wrapper);
          controls.push({ kind: control.kind, el: control.el, label: named, site: `${module.file}:${node.start}` });
        } else wrapper = wrapperLabel(node, module.code) ?? wrapper;
      }
      for (const child of children(node)) visit(child, label, wrapper);
    };
    visit(definition.body, undefined, undefined);
    const named = controls.flatMap((control) => {
      const id = control.el.attrs.get('id');
      const label = control.label ?? (id && labels.get(JSON.stringify(id)));
      const texts = [label, control.el.text, ...['aria-label', 'title', 'text', 'placeholder', 'value'].map((name) => control.el.attrs.get(name))];
      return texts.some(usesParams) ? [{ ...control, label }] : [];
    });
    return named.length ? named : undefined;
  }

  // Factories and components may build on each other, so look until nothing new turns up.
  for (let round = 0, changed = true; changed && round < 5; round++) {
    changed = false;
    for (const module of modules.values()) {
      for (const definition of module.definitions.values()) {
        const { id } = definition;
        if (elementFactories.has(id) || controlFactories.has(id) || componentTemplates.has(id) || helpers.has(id)) continue;
        const index = findElementFactory(module, definition);
        if (index !== undefined) elementFactories.set(id, index);
        else {
          if (makesLabel(module, definition)) labelMakers.add(id);
          const factory = findControlFactory(module, definition) ?? findFunctionTemplate(module, definition);
          const component = factory ? undefined : findComponentTemplate(module, definition);
          const helper = factory || component ? undefined : findHelper(module, definition);
          if (factory) controlFactories.set(id, factory);
          else if (component) componentTemplates.set(id, component);
          else if (helper) helpers.set(id, helper);
          else continue;
        }
        changed = true;
      }
    }
  }

  for (const module of modules.values()) {
    for (const definition of module.definitions.values()) {
      const template = findListTemplate(module, definition);
      if (template) listTemplates.set(definition.id, template);
    }
  }

  // The entries written out in a list given to a component as data, each with when it is there.
  interface Entry {
    object: Node;
    conditions: string[];
    // Where it is written; entries made by a function are where their literal is.
    offset: number;
    // What the parameters stand for, in an object made by a function from a literal.
    given: Map<string, Node>;
  }
  function entriesGiven(module: Module, node: Node | null | undefined, conditions: string[], depth = 0): Entry[] {
    if (!node || depth > 5) return [];
    const next = (child: Node, extra?: string) => entriesGiven(module, child, extra ? [...conditions, extra] : conditions, depth + 1);
    const text = (part: Node) => source(module.code, part);
    switch (node.type) {
      case 'ObjectExpression':
        return [{ object: node, conditions, offset: node.start, given: new Map() }];
      case 'ArrayExpression':
        return node.elements.flatMap((item: Node | null) => (item ? next(item.type === 'SpreadElement' ? item.argument : item) : []));
      case 'ConditionalExpression':
        return [...next(node.consequent, text(node.test)), ...next(node.alternate, `!(${text(node.test)})`)];
      case 'LogicalExpression':
        return node.operator === '&&' ? next(node.right, text(node.left)) : [...next(node.left), ...next(node.right)];
      case 'Identifier': {
        const value = valueOf(module, node.name);
        return value ? next(value) : [];
      }
      case 'TSAsExpression':
      case 'TSSatisfiesExpression':
      case 'ParenthesizedExpression':
        return next(node.expression);
    }
    if (node.type !== 'CallExpression' || node.callee.type !== 'MemberExpression') return [];
    const method = node.callee.property.name;
    if (method === 'filter') return next(node.callee.object);
    const [callback] = node.arguments;
    if (method !== 'map' || !isFunction(callback)) return [];
    let list: Node | undefined = node.callee.object;
    if (list?.type === 'Identifier') list = valueOf(module, list.name);
    while (list?.type === 'TSAsExpression') list = list.expression;
    if (list?.type !== 'ArrayExpression') return [];
    return list.elements.flatMap((item: Node | null): Entry[] => {
      if (item?.type !== 'Literal') return [];
      let given = bound(callback!.params, [item]);
      let body: Node = callback!.body;
      // Through a local helper, as in names.map((name) => option(name)).
      const name = body.type === 'CallExpression' ? calleeName(body) : undefined;
      const helper = name ? lookup(module, name) : undefined;
      if (helper) {
        given = bound(helper.params, body.arguments.map((arg: Node) => (arg.type === 'Identifier' ? (given.get(arg.name) ?? arg) : arg)));
        body = helper.body;
      }
      if (body.type === 'BlockStatement') body = body.body.find((line: Node) => line.type === 'ReturnStatement')?.argument ?? body;
      while (body.type === 'ParenthesizedExpression') body = body.expression;
      return body.type === 'ObjectExpression' ? [{ object: body, conditions, offset: item.start, given }] : [];
    });
  }
  const bound = (params: Node[], args: Node[]) =>
    new Map<string, Node>(params.flatMap((param, at) => (param.type === 'Identifier' && args[at] ? [[param.name as string, args[at]!] as const] : [])));

  // Components that offer the entries they are given in a menu.
  const OFFERS = /(Menu|Actions?|Dropdown|Button|Overflow|Popover|Toolbar)/;

  function menuEntries(module: Module, node: Node, tag: string, add: (kind: Kind, el: Element, offset: number, conditions: string[]) => void) {
    for (const attribute of node.openingElement.attributes) {
      const prop = attribute.name?.name;
      if (!/^(items|actions|menuItems)$/.test(prop) || attribute.value?.type !== 'JSXExpressionContainer') continue;
      if (prop === 'items' && !OFFERS.test(tag)) continue;
      const entries = entriesGiven(module, attribute.value.expression, []);
      entries.forEach(({ object, conditions, given, offset }) => {
        const properties = new Map(propertiesOf(object));
        const written = ['text', 'label', 'title'].map((key) => properties.get(key)).find(Boolean);
        const value = written?.type === 'Identifier' ? (given.get(written.name) ?? written) : written;
        const name = value && literal(partsOf(value, module.code))?.trim();
        if (!name) return;
        const kind = properties.has('href') ? 'link' : 'menuitem';
        add(kind, { ...element(kind === 'link' ? 'a' : 'menuitem'), text: [name] }, offset, conditions);
      });
    }
  }

  const found: Found[] = [];
  const labels = new Map<string, Part[]>();
  const labelKey = (scope: string, id: Part[]) => `${scope}|${JSON.stringify(id)}`;

  const definitionsByNode = new WeakMap<Module, Map<Node, Definition>>();
  const definitionAt = (module: Module, node: Node) => {
    let known = definitionsByNode.get(module);
    if (!known) {
      known = new Map();
      for (const item of module.definitions.values()) if (!known.has(item.node)) known.set(item.node, item);
      definitionsByNode.set(module, known);
    }
    return known.get(node);
  };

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
        layered: context.layered,
        wrapper: context.wrapper && withOptions(context.wrapper, values),
        hint: context.hint,
      });
    };

    if (node.type === 'JSXElement') {
      if (context.conditions.length) namesGiven(module, node, context.conditions);
      const control = jsxControl(module, node);
      const tag = fromJsx(node, module.code);
      const defined = lookup(module, tag.tag);
      const listed = defined && listTemplates.get(defined.id);
      if (listed) expandList(listed, node, context);
      else if (/^[A-Z]/.test(tag.tag)) menuEntries(module, node, tag.tag, (kind, el, offset, extra) => add(kind, el, undefined, offset, extra));
      if (LABELS.test(tag.tag)) {
        const target = tag.attrs.get('for');
        if (target) labels.set(labelKey(context.scope, target), tag.text);
        context = { ...context, label: tag.text };
      }
      // As in <FormControlLabel control={<Radio />} label="Pickup" />.
      const given = node.openingElement.attributes.some((attribute: Node) => attribute.name?.name === 'control') ? tag.attrs.get('label') : undefined;
      if (given) context = { ...context, label: given };
      if (control && !(context.choosing && control.kind === 'menuitem') && !(context.ownSelect && 'choice' in control)) {
        if (control.template) used.add(control.template);
        add(control.kind, control.el, control.label);
      }
      if (LAYERS.test(tag.tag) || literal(tag.attrs.get('role'))?.endsWith('dialog')) context = { ...context, layered: true };
      // What opens a layer is outside it.
      if (/Trigger$/.test(tag.tag)) context = { ...context, layered: false };
      // The items of a select are its choices, not menu entries.
      if (wellKnown(tag.tag) === 'combobox') context = { ...context, choosing: true };
      // What names a wrapper names the fields in it, not the buttons; a control keeps its own.
      if (!control) context = { ...context, wrapper: wrapperLabel(node, module.code) ?? context.wrapper };
      const library = /^[A-Z]/.test(tag.tag) && !defined && module.imports.has(tag.tag.split('.')[0]!);
      // A group may be linked to its field, instead of the field having a label of its own.
      const link = tag.attrs.get('fieldId') ?? tag.attrs.get('controlId') ?? tag.attrs.get('for');
      const group = link && !control ? wrapperLabel(node, module.code) : undefined;
      if (link && group) {
        labels.set(labelKey(context.scope, link), group);
        context = { ...context, linked: { id: JSON.stringify(link), label: group } };
      }
      // A field that is not recognised is still one when a group says it is its field.
      const id = tag.attrs.get('id');
      if (library && !control && id && context.linked?.id === JSON.stringify(id)) add('textbox', tag, context.linked.label);
      // A library's component may draw a button from a text it is given.
      if (library) {
        for (const value of buttonTexts(node, module.code)) {
          add('button', { ...element('button'), text: [value] }, undefined);
          found.at(-1)!.restates = true;
        }
      }
      // A form library's wrapper says which field this is.
      const field = tag.tag === 'Controller' || tag.tag === 'Field' ? literal(tag.attrs.get('name')) : undefined;
      if (field) context = { ...context, hint: `name="${field}"` };
    } else if (node.type === 'CallExpression') {
      const result = created(module, node, context.body);
      const name = calleeName(node);
      const definition = name ? lookup(module, name) : undefined;
      if (result?.el.tag === 'label' || (definition && labelMakers.has(definition.id))) labelArguments(module, node);
      const helper = definition && helpers.get(definition.id);
      if (helper) {
        used.add(definition.id);
        for (const template of helper) {
          const filled = instantiate(template, functionLookup(definition, node.arguments, module.code));
          add(template.kind, filled.el, filled.label);
        }
      } else if (result) {
        const kind = nativeKind(result.el);
        if (result.site) used.add(result.site);
        const target = result.el.attrs.get('for');
        if (result.el.tag === 'label') {
          if (target) labels.set(labelKey(context.scope, target), result.el.text);
          const text = firstText(node.arguments.slice(1), module.code);
          context = { ...context, label: text ?? result.el.text };
        }
        if (kind && !(result.variable && neverAttached(context.body, result.variable, node))) {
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

    const definition = definitionAt(module, node);
    if (definition) context = { ...context, scope: definition.id };
    // A select of the app's own is counted where it is used.
    if (definition && wellKnown(definition.name) === 'combobox') context = { ...context, choosing: true, ownSelect: true };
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
    } else if ((node.type === 'JSXAttribute' && node.name.name === 'steps') || (node.type === 'VariableDeclarator' && node.id.name === 'steps')) {
      for (const child of children(node)) walk(child, { ...context, steps: true });
    } else if (context.steps && node.type === 'ObjectExpression') {
      // A control of a wizard's step is found by going to the step.
      const properties = new Map(propertiesOf(node));
      const title = properties.get('title');
      const named = title && literal(partsOf(title, module.code));
      for (const child of children(node)) under(child, named && properties.has('content') ? `in the step "${named}"` : undefined);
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
  const templates = [...controlFactories, ...componentTemplates, ...[...helpers].flatMap(([id, list]) => list.map((one) => [id, one] as const))];
  const templateSites = new Set(templates.filter(([id]) => used.has(id)).map(([, template]) => template.site));
  // What a used list template makes is listed where it is used instead.
  const insideUsedList = (item: Found) =>
    [...usedLists].some(({ module, callback }) => item.file === module.file && item.offset >= callback.start && item.offset < callback.end);
  const scopes = Map.groupBy(found, (item) => item.scope);
  const listed = [...scopes.values()]
    .flatMap(withoutListParts)
    .filter((item) => !templateSites.has(`${item.file}:${item.offset}`) && (item.expanded || !insideUsedList(item)))
    .map((item) => {
      const id = item.el.attrs.get('id');
      const label = item.label ?? (id && labels.get(labelKey(item.scope, id))) ?? variableLabels.get(`${item.file}|${item.variable}`);
      return { ...item, label, conditions: [...item.conditions, ...addedUnder(item)] };
    });
  // A button text that only restates a control already listed in the file is not another one.
  const said = new Set<string>();
  const key = (item: Found) => `${item.file}|${nameOf(item.kind, item.el, item.label ?? item.wrapper).name?.toLowerCase()}`;
  for (const item of listed) if (!item.restates) said.add(key(item));
  return listed.filter((item) => {
    if (!item.restates) return true;
    if (said.has(key(item))) return false;
    said.add(key(item));
    return true;
  });
}
