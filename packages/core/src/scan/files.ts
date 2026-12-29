import { readdir, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { UserError } from '../config.ts';

const SCRIPT = /\.(tsx|jsx|ts|js|mjs)$/i;
const DECLARATION = /\.d\.ts$/i;
// UI written in these cannot be read, so coverage cannot be calculated when they are present.
const UNREADABLE = /\.(vue|svelte|astro|php|erb|cshtml|razor|hbs|ejs|pug|twig|liquid|cjs|cts|mts|coffee|elm|dart)$/i;
const SKIPPED = new Set(['node_modules', 'dist', 'build', 'coverage']);

export interface SourceFiles {
  scripts: string[];
  pages: string[];
  unreadable: string[];
  roots: string[];
}

export async function collectFiles(dir: string, sources: string[]): Promise<SourceFiles> {
  const found = new Set<string>();
  const roots: string[] = [];
  const walk = async (folder: string) => {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || SKIPPED.has(entry.name)) continue;
      const path = join(folder, entry.name);
      if (entry.isDirectory()) await walk(path);
      else found.add(path);
    }
  };
  for (const source of sources) {
    const path = resolve(dir, source);
    const info = await stat(path).catch(() => undefined);
    if (!info) throw new UserError(`The source "${source}" does not exist (looked for ${path}). Fix "source" in config.json.`);
    roots.push(info.isDirectory() ? path : dirname(path));
    if (info.isDirectory()) await walk(path);
    else found.add(path);
  }
  const all = [...found].sort();
  return {
    scripts: all.filter((file) => SCRIPT.test(file) && !DECLARATION.test(file)),
    pages: all.filter((file) => /\.html?$/i.test(file)),
    unreadable: all.filter((file) => UNREADABLE.test(file)),
    roots,
  };
}

// Finds the source file an import or script address points at, if it is one of ours.
export function resolveImport(specifier: string, from: string, files: { has(path: string): boolean }, roots: string[]): string | undefined {
  const clean = specifier.replace(/[?#].*$/, '');
  const bases: string[] = [];
  if (clean.startsWith('.')) bases.push(resolve(dirname(from), clean));
  else if (clean.startsWith('/')) {
    for (const folder of [dirname(from), ...roots, ...roots.map((root) => dirname(root))]) bases.push(join(folder, clean));
  } else if (/^[@~]\//.test(clean)) {
    for (const root of roots) bases.push(join(root, clean.slice(2)), join(root, 'src', clean.slice(2)));
  } else if (/\.html?$/i.test(from)) bases.push(resolve(dirname(from), clean));
  for (const base of bases) {
    if (base.includes('*')) continue;
    const stem = base.replace(/\.(m?js|jsx)$/, '');
    const candidates = [base, ...['.ts', '.tsx', '.js', '.jsx', '.mjs'].flatMap((ext) => [stem + ext, join(base, `index${ext}`)])];
    const match = candidates.find((candidate) => files.has(candidate));
    if (match) return match;
  }
  return undefined;
}

// The files that an import of many at once, or of a name only known when it runs, may load.
export function resolveImports(specifier: string, from: string, files: Set<string>, roots: string[]): string[] {
  const clean = specifier.replace(/[?#].*$/, '');
  if (!clean.includes('*')) return [resolveImport(specifier, from, files, roots) ?? []].flat();
  // Without a folder to look in, anything would match.
  if (!/^([./]|[@~]\/)[^*]*\//.test(clean)) return [];
  const bases = clean.startsWith('.')
    ? [resolve(dirname(from), clean)]
    : roots.flatMap((root) => (/^[@~]\//.test(clean) ? [join(root, clean.slice(2)), join(root, 'src', clean.slice(2))] : [join(root, clean), join(dirname(root), clean)]));
  const slashed = (path: string) => path.replaceAll('\\', '/');
  const patterns = bases.map((base) => {
    const source = slashed(base)
      .split(/(\*\*\/|\*\*|\*|\{[^}]*\})/)
      .map((part) =>
        part === '**/' ? '(.*/)?' : part === '**' ? '.*' : part === '*' ? '[^/]*' : /^\{.*\}$/.test(part) ? `(${part.slice(1, -1).split(',').map(literal).join('|')})` : literal(part),
      )
      .join('');
    // One loaded by name may leave out the extension, or name a folder.
    return new RegExp(`^${source}((/index)?\\.(tsx|jsx|ts|js|mjs))?$`);
  });
  return [...files].filter((file) => file !== from && patterns.some((pattern) => pattern.test(slashed(file))));
}

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Everything that can be loaded starting from the entry files.
export function reachableFrom(entries: string[], imports: Map<string, string[]>): Set<string> {
  const reached = new Set(entries);
  for (const file of reached) for (const next of imports.get(file) ?? []) reached.add(next);
  return reached;
}
