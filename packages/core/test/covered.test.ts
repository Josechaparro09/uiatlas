import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { launchBrowser, walk, type Control } from '../src/index.ts';
import { project } from './project.ts';
import { serve } from './serve.ts';

const browser = await launchBrowser();
const server = await serve('covered-app');
const folders: string[] = [];
afterAll(async () => {
  await browser.close();
  await server.close();
  await Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true })));
});

const control = (id: string, kind: Control['kind'], name: string, reach: Control['reach'] = [{ goto: '/' }]): Control => ({
  id,
  kind,
  name,
  roles: ['visitor'],
  origin: 'inferred',
  reach,
});

async function walked(controls: Control[], origin = server.origin) {
  const dir = await mkdtemp(join(tmpdir(), 'uiatlas-covered-'));
  folders.push(dir);
  await mkdir(join(dir, 'screens'));
  await writeFile(join(dir, 'screens', 'home.json'), JSON.stringify({ version: '1', id: 'home', path: '/', title: 'New transfer', controls }));
  const result = await walk(project(dir, { baseUrl: origin, roles: { visitor: {} } }), { browser, patience: 600 });
  return Object.fromEntries(Object.entries(result.controls).map(([id, each]) => [id, Object.values(each.roles)[0]!]));
}

const origin = control('home.origin', 'combobox', 'Origin');
const target = control('home.target', 'combobox', 'Destination');

describe('a list whose box is under what is drawn for it', () => {
  test('is opened where a person clicks, though the box itself gets no pointer', async () => {
    const next = control('home.next', 'button', 'Next', [{ goto: '/' }, { select: 'home.origin', option: 'South' }]);
    const result = await walked([origin, next]);
    expect(result['home.next']).toMatchObject({ status: 'confirmed' });
  });

  test('is opened too when that box is also see-through', async () => {
    const reason = control('home.reason', 'combobox', 'Reason');
    const explain = control('home.explain', 'button', 'Explain', [{ goto: '/' }, { select: 'home.reason', option: 'Other' }]);
    const result = await walked([reason, explain]);
    expect(result['home.explain']).toMatchObject({ status: 'confirmed' });
  });

  test('is not opened through another control that lies on it, and the message names that one', async () => {
    const reach: Control['reach'] = [{ goto: '/' }, { select: 'home.target', option: 'East' }];
    const result = await walked([target, control('home.wiped', 'other', 'All branches deleted', reach)]);
    expect(result['home.wiped']).toMatchObject({ status: 'way failed', step: 2, message: expect.stringContaining('covered by the button "Delete all branches"') });
  });
});

describe('a date that a calendar does not let be picked', () => {
  test('makes the way fail and says so, rather than taking another day', async () => {
    const picker = await serve('picker-app');
    const day = control('home.day', 'button', 'Visit day');
    const consent = control('home.consent', 'checkbox', 'Consent');
    const print = (id: string, example: string) =>
      control(id, 'button', 'Print slip', [{ goto: '/' }, { fill: 'home.day', example }, { click: 'home.consent' }, { click: 'home.book' }]);
    try {
      const controls = [day, consent, control('home.book', 'button', 'Book'), print('home.free', '2026-10-28'), print('home.taken', '2026-10-12')];
      const result = await walked(controls, picker.origin);
      expect(result['home.free']).toMatchObject({ status: 'confirmed' });
      expect(result['home.taken']).toMatchObject({ status: 'way failed', step: 2, message: expect.stringContaining('the calendar does not let 2026-10-12 be picked') });
    } finally {
      await picker.close();
    }
  }, 60_000);
});
