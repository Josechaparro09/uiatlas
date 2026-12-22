// Reads an app's source and lists every control written in it.
import { readFile } from 'node:fs/promises';
import { dirname, relative } from 'node:path';
import type { Project } from '../config.ts';
import type { Kind } from '../kinds.ts';
import { analyze, type Found } from './analyze.ts';
import { collectFiles, reachableFrom, resolveImport } from './files.ts';
import { markupControls } from './markup-controls.ts';
import { parseMarkup, type MarkupNode } from './markup.ts';
import { nameOf, type Name } from './model.ts';
import { readModule, type Module } from './module.ts';

export interface ScanControl extends Name {
  kind: Kind;
  file: string;
  line: number;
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
    const targets = specifiers.flatMap((specifier) => resolveImport(specifier, from, files, found.roots) ?? []);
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

  const controls = [...analyze(modules, found.roots, project.components), ...pageControls].map((item) => ({
    ...nameOf(item.kind, item.el, item.label),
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
  };
}

function scriptsIn(node: MarkupNode): MarkupNode[] {
  return node.children.flatMap((child) => (typeof child === 'string' ? [] : child.tag === 'script' ? [child] : scriptsIn(child)));
}
