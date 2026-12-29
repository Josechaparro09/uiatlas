// Sets up a project: a config, what to leave out of version control, and the assistant skills.
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UserError } from './config.ts';

export interface InitOptions {
  url: string;
  // Where the project is; the flags are relative to it.
  cwd?: string;
  dir?: string;
  sources?: string[];
  agent?: 'claude' | 'agents';
  skills?: string;
}

const IGNORED = ['scan.json', 'explore.json', 'coverage.json', '*.state.json'];
const SKILL_FOLDERS = { claude: '.claude/skills', agents: '.agents/skills' };
const SKILLS = fileURLToPath(new URL('../skills', import.meta.url));

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

export async function init(options: InitOptions): Promise<string> {
  const { url, cwd = process.cwd(), agent = 'claude' } = options;
  const address = URL.canParse(url) ? new URL(url) : undefined;
  if (!address || !/^https?:$/.test(address.protocol)) {
    throw new UserError(`"${url}" is not the address of an app. Give --url an http or https address, such as http://localhost:3000.`);
  }
  if (!Object.hasOwn(SKILL_FOLDERS, agent)) throw new UserError(`Unknown agent "${agent}". Use --agent claude or --agent agents.`);

  const dir = resolve(cwd, options.dir ?? 'uiatlas');
  let sources = options.sources ?? [];
  if (!sources.length) {
    sources = [];
    for (const candidate of ['src', 'index.html']) if (await exists(join(cwd, candidate))) sources.push(candidate);
  }
  const forward = (path: string) => path.replaceAll('\\', '/');
  const config = {
    version: '1',
    baseUrl: url,
    allow: [address.origin],
    source: sources.map((source) => forward(relative(dir, resolve(cwd, source))) || '.'),
    writes: 'block',
    roles: { user: {} },
  };

  const lines: string[] = [];
  const create = async (file: string, content: string | Buffer) => {
    const shown = forward(relative(cwd, file));
    await mkdir(dirname(file), { recursive: true });
    try {
      await writeFile(file, content, { flag: 'wx' });
      lines.push(`created ${shown}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const same = (await readFile(file)).equals(Buffer.from(content));
      lines.push(same ? `unchanged ${shown}` : `kept ${shown} (it exists with different content)`);
    }
  };

  await create(join(dir, 'config.json'), `${JSON.stringify(config, null, 2)}\n`);
  await create(join(dir, '.gitignore'), `${IGNORED.join('\n')}\n`);
  const skills = options.skills ?? SKILLS;
  const entries = (await exists(skills)) ? await readdir(skills, { recursive: true, withFileTypes: true }) : [];
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
  for (const file of files.sort()) {
    await create(join(cwd, SKILL_FOLDERS[agent], relative(skills, file)), await readFile(file));
  }
  if (!files.length) lines.push(`no skills found in ${forward(skills)}`);
  if (!config.source.length) lines.push('No ./src or ./index.html was found: add "source" to config.json to get coverage.');
  lines.push('Next: Ask your assistant: map this app');
  return lines.join('\n');
}
