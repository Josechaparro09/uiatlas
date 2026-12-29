#!/usr/bin/env node
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import {
  explore,
  find,
  formatFind,
  init,
  limitWarning,
  loadConfig,
  report,
  resetWarning,
  scan,
  UserError,
  validate,
  walk,
  type ExploreResult,
  type Project,
  type ScanResult,
} from './index.ts';
import { readNotes } from './map-files.ts';

const HELP = `Usage: uiatlas <command> [--dir <folder>]

Commands:
  init --url <baseUrl>    write config.json and copy the assistant skills
      [--source <path>]...  what to read (default: ./src and ./index.html)
      [--agent claude|agents]  skills go to .claude/skills or .agents/skills
  scan                    read the source and write scan.json
  explore                 explore the running app in a browser and write explore.json
  report                  compare both and write screens/*.json and coverage.json
  find "<words>"          look up flows and controls by words
      [--role <role>] [--json]
  validate [flow-id ...]  check the files and run the flows in a browser
      [--allow-partial]     do not fail for flows cut short because writes are blocked
  walk [screen-id ...]    check a map written from the source against the running app
      [--all]               walk also what was confirmed before and has not changed

Options:
  --dir <folder>  folder that holds config.json (default: ./uiatlas)
  --help          show this help`;

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

// What forcing states added, or why it was not done.
function forcedLine(forced: ExploreResult['forced']): string[] {
  if (!forced) return [];
  if (forced.skipped) return [`No states were forced: ${forced.skipped}.`];
  return [`Forced states: ${forced.tries} tries in ${forced.seconds}s; ${forced.recovered} controls then found a real way, ${forced.controls.length} exist with no way found.`];
}

async function readResult<T>(project: Project, command: 'scan' | 'explore'): Promise<T> {
  const file = join(project.dir, `${command}.json`);
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    throw new UserError(`Cannot read ${file}. Run "uiatlas ${command}" first.`);
  }
}

interface Values {
  dir: string;
  url?: string;
  source?: string[];
  agent?: string;
  role?: string;
  json?: boolean;
  'allow-partial'?: boolean;
  all?: boolean;
}

interface Command {
  options?: ParseArgsOptionsConfig;
  // Whether it takes words after its name.
  words?: boolean;
  run: (values: Values, words: string[]) => Promise<string | { text: string; code: number }>;
}

const project = (run: (project: Project) => Promise<string>): Command => ({ run: async ({ dir }) => run(await loadConfig(dir)) });

const COMMANDS: Record<string, Command> = {
  init: {
    options: { url: { type: 'string' }, source: { type: 'string', multiple: true }, agent: { type: 'string' } },
    async run({ dir, url, source, agent }) {
      if (!url) throw new UserError('Give the address of your app: uiatlas init --url http://localhost:3000');
      return init({ url, dir, ...(source ? { sources: source } : {}), ...(agent ? { agent: agent as 'claude' | 'agents' } : {}) });
    },
  },
  scan: project(async (project) => {
    const result = await scan(project);
    await writeFile(join(project.dir, 'scan.json'), json(result));
    const unreadable = result.unreadable.length ? `, ${result.unreadable.length} of which cannot be read` : '';
    const none = project.source.length ? '' : ' No "source" is given in config.json, so coverage cannot be calculated.';
    return `Found ${result.controls.length} controls in ${result.files} source files${unreadable}.${none}`;
  }),
  explore: project(async (project) => {
    const warning = resetWarning(project);
    // Said before the run, which takes a while.
    if (warning) console.log(warning);
    const result = await explore(project, { progress: { every: 15_000, tell: (line) => console.error(line) } });
    await writeFile(join(project.dir, 'explore.json'), json(result));
    const blocked = result.blocked.reduce((sum, item) => sum + item.count, 0);
    return [
      ...limitWarning(result.limit, project),
      `Saw ${result.controls.length} controls on ${result.screens.length} screens after ${result.actions} actions.`,
      `Limit reached: ${result.limit.hit ?? 'none'} (${result.limit.queued.length} actions left). Blocked requests: ${blocked}. Failed actions: ${result.failures.length}.`,
      ...(result.warnings ?? []).filter((line) => line !== warning),
      ...(result.paths
        ? [`Ways to controls: ${result.paths.exploring} walked while exploring, ${result.paths.again + result.paths.shared} walked again (${result.paths.shared} of them for another role), ${result.paths.notConfirmed} not confirmed. ${result.paths.messages} messages follow an action.`]
        : []),
      ...forcedLine(result.forced),
    ].join('\n');
  }),
  report: project(async (project) => {
    const scanned = await readResult<ScanResult>(project, 'scan');
    const explored = await readResult<ExploreResult>(project, 'explore');
    const output = report(project, scanned, explored, await readNotes(project));
    const folder = join(project.dir, 'screens');
    await mkdir(folder, { recursive: true });
    // The folder is generated: screens that no longer exist must not stay behind.
    const current = new Set(output.screens.map((screen) => `${screen.id}.json`));
    for (const file of await readdir(folder)) {
      if (file.endsWith('.json') && !current.has(file)) await rm(join(folder, file));
    }
    for (const screen of output.screens) await writeFile(join(folder, `${screen.id}.json`), json(screen));
    await writeFile(join(project.dir, 'coverage.json'), json(output.coverage));
    return output.summary;
  }),
  find: {
    options: { role: { type: 'string' }, json: { type: 'boolean' } },
    words: true,
    async run({ dir, role, json }, words) {
      if (!words.length) throw new UserError('Say what to look for: uiatlas find "create a user"');
      const result = await find(dir, words.join(' '), role ? { role } : {});
      return json ? JSON.stringify(result) : formatFind(result);
    },
  },
  walk: {
    options: { all: { type: 'boolean' } },
    words: true,
    async run({ dir, all }, ids) {
      const result = await walk(await loadConfig(dir), { ids, ...(all ? { all } : {}) });
      return { text: result.text, code: result.ok ? 0 : 1 };
    },
  },
  validate: {
    options: { 'allow-partial': { type: 'boolean' } },
    words: true,
    async run(values, ids) {
      const result = await validate(await loadConfig(values.dir), { ids, allowPartial: values['allow-partial'] ?? false });
      return { text: result.text, code: result.ok ? 0 : 1 };
    },
  },
};

async function main() {
  const args = process.argv.slice(2);
  const common: ParseArgsOptionsConfig = { dir: { type: 'string', default: 'uiatlas' }, help: { type: 'boolean', short: 'h' } };
  const every = Object.assign({}, common, ...Object.values(COMMANDS).map((command) => command.options));
  // A first look finds the command, which says which options it takes.
  const [name] = parseArgs({ args, options: every, allowPositionals: true, strict: false }).positionals;
  const command = name && Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  const { values, positionals } = parseArgs({ args, options: { ...common, ...(command ? command.options : every) }, allowPositionals: true });
  if ((values as { help?: boolean }).help) return console.log(HELP);
  const words = positionals.slice(1);
  if (!command || (words.length && !command.words)) {
    throw new UserError(`${name ? `Unknown command "${positionals.join(' ')}".` : 'No command given.'}\n\n${HELP}`);
  }
  const result = await command.run(values as unknown as Values, words);
  if (typeof result === 'string') return console.log(result);
  console.log(result.text);
  process.exitCode = result.code;
}

try {
  await main();
} catch (error) {
  console.error(`uiatlas: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
