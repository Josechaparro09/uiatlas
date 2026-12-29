// Reads an app's source and lists every control written in it.
import { readFile } from 'node:fs/promises';
import { dirname, relative } from 'node:path';
import type { Project } from '../config.ts';
import type { Kind } from '../kinds.ts';
import { isId } from '../schema.ts';
import { analyze, LABELLED, type Found, type Written } from './analyze.ts';
import { collectFiles, reachableFrom, resolveImports } from './files.ts';
import { markupControls } from './markup-controls.ts';
import { parseMarkup, type MarkupNode } from './markup.ts';
import { literal, nameOf, type Name } from './model.ts';
import { readModule, type Module } from './module.ts';

export interface ScanControl extends Name {
  kind: Kind;
  file: string;
  line: number;
  // A data-guide written out in the source.
  guide?: string;
  // A status message, or a control inside a dialog: what could be seen as it is limited.
  message?: true;
  layered?: true;
  // The name or id in the code of a control whose name cannot be read.
  hint?: string;
  conditions: string[];
  repeated: boolean;
  // Whether anything the app loads imports the file.
  reachable: boolean;
}

export interface ScanResult {
  version: '1';
  files: number;
  // Source files whose controls could not be read.
  unreadable: { file: string; reason: string }[];
  controls: ScanControl[];
  // File -> the source files it imports.
  imports?: Record<string, string[]>;
  // The texts that name something shown only under a condition.
  written?: { file: string; line: number; conditions: string[]; text: string }[];
}

export async function scan(project: Project): Promise<ScanResult> {
  const found = await collectFiles(project.dir, project.source);
  const base = dirname(project.dir);
  const shown = (file: string) => relative(base, file).replaceAll('\\', '/');
  const read = async (file: string) => (await readFile(file, 'utf8')).replace(/^\uFEFF/, '');

  const unreadable = found.unreadable.map((file) => ({ file: shown(file), reason: 'this kind of file is not supported' }));
  const modules = new Map<string, Module>();
  const codes = new Map<string, string>();
  for (const file of found.scripts) {
    const module = readModule(file, await read(file));
    codes.set(file, module.code);
    if (module.error) unreadable.push({ file: shown(file), reason: module.error });
    modules.set(file, module);
  }

  const files = new Set([...found.scripts, ...found.pages]);
  const imports = new Map<string, string[]>();
  const link = (from: string, specifiers: string[]) => {
    const targets = specifiers.flatMap((specifier) => resolveImports(specifier, from, files, found.roots));
    imports.set(from, [...(imports.get(from) ?? []), ...targets]);
  };
  for (const module of modules.values()) link(module.file, module.specifiers);

  const pageControls: Found[] = [];
  for (const file of found.pages) {
    const code = await read(file);
    codes.set(file, code);
    const document = parseMarkup(code);
    for (const script of scriptsIn(document)) {
      const address = script.attrs.get('src');
      if (address) link(file, [/^([./]|[a-z]+:)/i.test(address) ? address : `./${address}`]);
      else {
        const inline = String(script.children[0] ?? '');
        const path = `${file}#${script.start}.js`;
        link(file, readModule(path, inline).specifiers);
      }
    }
    for (const control of markupControls(document, project.components)) {
      pageControls.push({ ...control, file, offset: control.start, repeated: false, scope: file });
    }
  }

  const linked = found.pages.flatMap((page) => imports.get(page) ?? []);
  const imported = new Set([...imports.values()].flat());
  // Without a page that loads any of the scripts, the entry points are the files nobody imports.
  const entries = linked.length ? found.pages : [...found.pages, ...found.scripts.filter((file) => !imported.has(file))];
  const reachable = reachableFrom(entries, imports);

  const guideIn = (value: string | undefined) => (value !== undefined && isId(value) ? { guide: value } : {});

  // Failing a name or an id, what the code does with the control, or the icon it shows.
  function codeHint(item: Found) {
    for (const attribute of ['onClick', 'onPress', 'onChange', 'icon']) {
      const [part] = item.el.attrs.get(attribute) ?? [];
      if (part && typeof part !== 'string' && part.expr.length <= 40) return `${attribute}={${part.expr}}`;
    }
    return undefined;
  }

  function named(item: Found) {
    const own = nameOf(item.kind, item.el, item.label);
    let name = own;
    if (item.wrapper && LABELLED.has(item.kind)) {
      // The label of the wrapper goes before a placeholder, which is what shows while empty.
      const bare = { ...item.el, attrs: new Map([...item.el.attrs].filter(([attribute]) => attribute !== 'placeholder')) };
      const said = nameOf(item.kind, bare, item.label);
      if (said.name === null && said.nameExpression === undefined) name = nameOf(item.kind, item.el, item.wrapper);
    }
    if (name.name !== null) return name;
    const key = ['name', 'id'].map((attribute) => [attribute, literal(item.el.attrs.get(attribute))] as const).find(([, value]) => value);
    const hint = key ? `${key[0]}="${key[1]}"` : (item.hint ?? codeHint(item));
    return { ...name, ...(hint ? { hint } : {}) };
  }
  // What one item of a list given to a component makes is named by that item.
  const written: Written[] = [];
  const all = [...analyze(modules, found.roots, project.components, written), ...pageControls].map((item) => {
    const name = named(item as never) as ReturnType<typeof named> & { nameOptions?: string[] };
    const [only, ...rest] = name.nameOptions ?? [];
    if (!('expanded' in item) || only === undefined || rest.length) return { item, name };
    const { nameOptions, ...other } = name;
    return { item, name: { ...other, name: only } };
  });
  const controls = all.map(({ item, name }) => ({
    ...guideIn(literal(item.el.attrs.get('data-guide'))),
    ...name,
    ...(['status', 'alert'].includes(literal(item.el.attrs.get('role')) ?? '') ? { message: true as const } : {}),
    ...(item.layered ? { layered: true as const } : {}),
    kind: item.kind,
    file: shown(item.file),
    offset: item.offset,
    line: codes.get(item.file)!.slice(0, item.offset).split('\n').length,
    conditions: item.conditions,
    repeated: item.repeated,
    reachable: reachable.has(item.file),
  }));
  controls.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.offset - b.offset));
  return {
    version: '1',
    files: files.size,
    unreadable,
    controls: controls.map(({ offset, ...control }) => control),
    imports: Object.fromEntries([...imports].filter(([, to]) => to.length).map(([from, to]) => [shown(from), [...new Set(to.map(shown))]])),
    written: written.map(({ file, offset, conditions, text }) => ({ file: shown(file), line: codes.get(file)!.slice(0, offset).split('\n').length, conditions, text })),
  };
}

function scriptsIn(node: MarkupNode): MarkupNode[] {
  return node.children.flatMap((child) => (typeof child === 'string' ? [] : child.tag === 'script' ? [child] : scriptsIn(child)));
}
