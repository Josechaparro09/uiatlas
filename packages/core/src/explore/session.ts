// One replay: a fresh isolated page, taken along a path of actions.
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser, ElementHandle, Page } from 'playwright';
import { UserError, type Project } from '../config.ts';
import { INPUT_KINDS, ROLE_KINDS, TAG_KINDS } from '../kinds.ts';
import { collect, watch, type Seen } from './in-page.ts';
import { keyOf } from './identity.ts';
import { guard, type BlockedLog, type CachedResponse } from './safety.ts';

export interface Action {
  type: 'click' | 'fill' | 'select';
  key: string;
  value?: string;
}

export interface Snapshot {
  path: string;
  title: string;
  controls: (Seen & { key: string })[];
  messages: string[];
}

const TABLES = { roleKinds: ROLE_KINDS, inputKinds: INPUT_KINDS, tagKinds: TAG_KINDS };

export interface Role {
  name: string;
  query: Record<string, string>;
  storageState?: string | undefined;
}

export interface Replay {
  project: Project;
  browser: Browser;
  role: Role;
  blocked: BlockedLog;
  cache: Map<string, CachedResponse>;
}

export async function replay(run: Replay, route: string, actions: Action[]): Promise<Snapshot> {
  const { project, role } = run;
  const context = await run.browser.newContext({
    serviceWorkers: 'block',
    acceptDownloads: false,
    ...(role.storageState ? { storageState: resolve(project.dir, role.storageState) } : {}),
  });
  try {
    await guard(context, project, run.blocked, run.cache);
    await context.addInitScript(watch);
    if (project.reset) await reset(project);
    const page = await context.newPage();
    context.on('page', (other) => void other.close().catch(() => {}));
    page.on('dialog', (dialog) => void dialog.dismiss().catch(() => {}));
    let pending = 0;
    page.on('request', () => pending++);
    page.on('requestfinished', () => pending--);
    page.on('requestfailed', () => pending--);

    const address = new URL(route, project.baseUrl);
    for (const [key, value] of Object.entries(role.query)) address.searchParams.set(key, value);
    await page.goto(address.href, { timeout: 15_000 });
    const settle = () => settled(page, () => pending);
    await settle();

    for (const action of actions) {
      const snapshot = await look(page);
      const target = snapshot.controls.find((control) => control.key === action.key);
      if (!target) throw new Error('the control was no longer there');
      const handle = await page.evaluateHandle((index) => (window as any).__uiatlas.elements[index] as Element, target.index);
      await act(handle.asElement() as ElementHandle<Element>, action);
      await settle();
    }
    return await look(page);
  } finally {
    await context.close();
  }
}

async function reset(project: Project) {
  const address = new URL(project.reset!.path, project.baseUrl);
  const response = await fetch(address, { method: project.reset!.method, redirect: 'error', signal: AbortSignal.timeout(5000) }).catch(
    (error: Error) => error.message,
  );
  if (typeof response === 'string' || !response.ok) {
    const why = typeof response === 'string' ? response : `status ${response.status}`;
    throw new UserError(`The reset request ${project.reset!.method} ${address.href} failed (${why}). Check "reset" in config.json.`);
  }
}

async function act(element: ElementHandle<Element>, action: Action) {
  // Long enough for a busy machine; a covered element costs the whole of it.
  const options = { timeout: 3000 };
  if (action.type === 'fill') {
    await element.fill(action.value!, options);
    // Some apps only react once the field reports a finished change.
    await element.dispatchEvent('change');
  } else if (action.type === 'select') await element.selectOption({ label: action.value! }, options);
  else await element.click(options);
}

// Waits until no request, short timer or change to the page is left, but never for long.
async function settled(page: Page, pending: () => number) {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const quiet = await page
      .evaluate(() => {
        const state = (window as any).__uiatlas;
        return document.readyState === 'complete' && state && state.timers.size === 0 && performance.now() - state.changed > 100;
      })
      .catch(() => false);
    if (quiet && pending() <= 0) return;
    await sleep(20);
  }
}

async function look(page: Page): Promise<Snapshot> {
  const seen = await page.evaluate(collect, TABLES);
  const path = new URL(page.url()).pathname;
  return { path, title: seen.title, messages: seen.messages, controls: seen.controls.map((control) => ({ ...control, key: keyOf(path, control) })) };
}
