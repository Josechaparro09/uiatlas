import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { launchBrowser, walk, type Control, type WalkResult } from '../src/index.ts';
import { project } from './project.ts';
import { serve } from './serve.ts';

const browser = await launchBrowser();
const server = await serve('listening-app');
let folder: string;
afterAll(async () => {
  await browser.close();
  await server.close();
  await rm(folder, { recursive: true, force: true });
});

const button = (id: string, name: string | null): Control => ({ id, kind: 'button', name, roles: ['visitor'], origin: 'inferred', reach: [{ goto: '/' }] });

describe('a component library that listens for clicks on everything it draws', () => {
  let result: WalkResult;
  test('does not make what only listens stand beside a real control without a name', async () => {
    folder = await mkdtemp(join(tmpdir(), 'uiatlas-listening-'));
    await mkdir(join(folder, 'screens'));
    const controls = [button('home.download', null), button('home.adjust', 'Adjust')];
    await writeFile(join(folder, 'screens', 'home.json'), JSON.stringify({ version: '1', id: 'home', path: '/', title: 'Stock', controls }));
    result = await walk(project(folder, { baseUrl: server.origin, roles: { visitor: {} } }), { browser, patience: 600 });
    expect(result.controls['home.download']!.roles.visitor).toEqual({ status: 'confirmed' });
    expect(result.controls['home.download']!.locator).toMatch(/button/);
  });

  test('lists what looks like a control as missing from the map, and only counts the rest', () => {
    const missing = result.notInMap.filter((item) => !item.listens).map((item) => item.name);
    expect(missing.sort()).toEqual(['Print labels', 'Units']);
    expect(result.notInMap.filter((item) => item.listens).map((item) => item.name).sort()).toEqual(['Active', 'Code', 'State']);
    expect(result.text).toContain('On screen and not in the map (2):');
    expect(result.text).toContain('3 more take clicks but do not look like controls');
    expect(result.text).not.toMatch(/"(Code|State|Active)"/);
  });
});
