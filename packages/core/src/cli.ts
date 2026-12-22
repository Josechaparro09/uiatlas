#!/usr/bin/env node
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { explore, loadConfig, report, scan, UserError, type ExploreResult, type Project, type ScanResult } from './index.ts';

const HELP = `Usage: uiatlas <command> [--dir <folder>]

Commands:
  scan      read the source and write scan.json
  explore   explore the running app in a browser and write explore.json
  report    compare both and write screens/*.json and coverage.json

Options:
  --dir <folder>  folder that holds config.json (default: ./uiatlas)
  --help          show this help`;

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

async function readResult<T>(project: Project, command: 'scan' | 'explore'): Promise<T> {
  const file = join(project.dir, `${command}.json`);
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    throw new UserError(`Cannot read ${file}. Run "uiatlas ${command}" first.`);
  }
}

const COMMANDS: Record<string, (project: Project) => Promise<string>> = {
  async scan(project) {
    const result = await scan(project);
    await writeFile(join(project.dir, 'scan.json'), json(result));
    const unreadable = result.unreadable.length ? `, ${result.unreadable.length} of which cannot be read` : '';
    const none = project.source.length ? '' : ' No "source" is given in config.json, so coverage cannot be calculated.';
    return `Found ${result.controls.length} controls in ${result.files} source files${unreadable}.${none}`;
  },
  async explore(project) {
    const result = await explore(project);
    await writeFile(join(project.dir, 'explore.json'), json(result));
    const blocked = result.blocked.reduce((sum, item) => sum + item.count, 0);
    return [
      `Saw ${result.controls.length} controls on ${result.screens.length} screens after ${result.actions} actions.`,
      `Limit reached: ${result.limit.hit ?? 'none'} (${result.limit.queued.length} actions left). Blocked requests: ${blocked}. Failed actions: ${result.failures.length}.`,
    ].join('\n');
  },
  async report(project) {
    const output = report(project, await readResult<ScanResult>(project, 'scan'), await readResult<ExploreResult>(project, 'explore'));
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
  },
};

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { dir: { type: 'string', default: 'uiatlas' }, help: { type: 'boolean', short: 'h', default: false } },
  });
  if (values.help) return console.log(HELP);
  const [name, ...extra] = positionals;
  const command = name && Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
  if (!command || extra.length) {
    throw new UserError(`${name ? `Unknown command "${positionals.join(' ')}".` : 'No command given.'}\n\n${HELP}`);
  }
  console.log(await command(await loadConfig(values.dir)));
}

try {
  await main();
} catch (error) {
  console.error(`uiatlas: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
