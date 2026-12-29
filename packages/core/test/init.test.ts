import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { init, loadConfig } from '../src/index.ts';

let root: string;
let skills: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'uiatlas-init-'));
  skills = join(root, 'skills');
  await mkdir(join(skills, 'map-app'), { recursive: true });
  await writeFile(join(skills, 'map-app', 'SKILL.md'), 'map');
});
afterAll(() => rm(root, { recursive: true, force: true }));

async function app(name: string) {
  const cwd = join(root, name);
  await mkdir(join(cwd, 'src'), { recursive: true });
  await writeFile(join(cwd, 'index.html'), '');
  return cwd;
}
const read = (...parts: string[]) => readFile(join(...parts), 'utf8');

describe('init', () => {
  test('writes a config that only allows the app, the ignore list and the skills', async () => {
    const cwd = await app('fresh');
    const text = await init({ cwd, dir: 'uiatlas', url: 'http://localhost:3000/app', skills });
    expect(await loadConfig(join(cwd, 'uiatlas'))).toMatchObject({
      baseUrl: 'http://localhost:3000/app',
      allow: ['http://localhost:3000'],
      source: ['../src', '../index.html'],
      writes: 'block',
      roles: { user: {} },
    });
    expect((await read(cwd, 'uiatlas', '.gitignore')).split('\n')).toEqual(['scan.json', 'explore.json', 'coverage.json', '*.state.json', '']);
    expect(await read(cwd, '.claude', 'skills', 'map-app', 'SKILL.md')).toBe('map');
    expect(text).toContain('created uiatlas/config.json');
    expect(text).toContain('Ask your assistant: map this app');
  });

  test('never overwrites, and a second run changes nothing', async () => {
    const cwd = await app('twice');
    await mkdir(join(cwd, 'uiatlas'), { recursive: true });
    await writeFile(join(cwd, 'uiatlas', '.gitignore'), 'mine\n');
    await init({ cwd, dir: 'uiatlas', url: 'http://localhost:3000', sources: ['src'], agent: 'agents', skills });
    const config = await read(cwd, 'uiatlas', 'config.json');
    expect(JSON.parse(config).source).toEqual(['../src']);
    const text = await init({ cwd, dir: 'uiatlas', url: 'http://localhost:4000', agent: 'agents', skills });
    expect(await read(cwd, 'uiatlas', 'config.json')).toBe(config);
    expect(await read(cwd, 'uiatlas', '.gitignore')).toBe('mine\n');
    expect(text).toContain('kept uiatlas/config.json (it exists with different content)');
    expect(text).not.toContain('created');
    expect(await readdir(join(cwd, '.agents', 'skills'))).toEqual(['map-app']);
  });

  test('rejects an address that is not http', async () => {
    const cwd = await app('bad');
    for (const url of ['file:///c:/app', 'localhost:3000', 'nonsense']) {
      await expect(init({ cwd, dir: 'uiatlas', url, skills })).rejects.toThrow('http');
    }
    expect(await readdir(cwd)).toEqual(['index.html', 'src']);
  });
});
