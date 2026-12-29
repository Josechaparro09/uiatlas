// Walks a wizard of rules as exploring would: each step is completed by the button that sends it.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser } from 'playwright';
import { BlockedLog } from '../../src/explore/safety.ts';
import { replay, type Action, type Replay } from '../../src/explore/session.ts';
import { project } from '../project.ts';
import { serveWizard, wizard } from './rules-wizard.ts';

export async function walk(browser: Browser, seed: number, withSource: boolean) {
  const spec = wizard(seed);
  const dir = await mkdtemp(join(tmpdir(), 'uiatlas-rules-'));
  const server = await serveWizard(spec, dir);
  const config = { baseUrl: server.origin, writes: 'allow', source: [withSource ? '../src' : '../none'] };
  const run: Replay = { project: project(join(dir, 'uiatlas'), config), browser, role: { name: 'default', query: {} }, blocked: new BlockedLog(), cache: new Map() };
  try {
    let snapshot = await replay(run, '/', []);
    let taken: Action[] = [];
    for (let step = 0; step < spec.steps; step++) {
      const button = snapshot.controls.find((control) => control.kind === 'button' && /^(Next|Siguiente|Submit|Enviar)$/.test(control.name ?? ''));
      if (!button) return { done: false, step, failing: 'no button' };
      snapshot = await replay(run, '/', [...taken, { type: 'complete', key: button.key }]);
      if (snapshot.rejected) break;
      taken = snapshot.taken!;
    }
    const done = snapshot.controls.some((control) => control.name === 'Start over');
    const failing = done ? '' : spec.fields.filter((field) => snapshot.title.replace('failing: ', '').split(',').includes(field.key)).map((field) => `${field.key}/${field.side}/${field.shown}`).join(' ');
    return { done, failing: failing || (done ? "" : snapshot.title) };
  } finally {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
}
