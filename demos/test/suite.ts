import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { Step } from '../../packages/core/src/index.ts';
import { answerKey, flows, screens, type AnswerEntry } from './truth.ts';

const WAIT = 3000;
const ROLES = ['admin', 'viewer'];
const controls = new Map(screens.flatMap((screen) => screen.controls.map((c) => [c.id, { ...c, screen }] as const)));

// Controls without a visible label are found the same way in any implementation.
const UNLABELLED: Record<string, (page: Page) => Locator> = {
  'reports.help': (page) => page.locator('main [tabindex="0"]:has(svg)'),
  'users.created-message': (page) => page.getByRole('status').filter({ hasText: 'created' }),
  'users.deactivated-message': (page) => page.getByRole('status').filter({ hasText: 'deactivated' }),
};

function locate(page: Page, id: string): Locator {
  const control = controls.get(id);
  if (!control) throw new Error(`No screen lists the control "${id}"`);
  const { kind, name } = control;
  let found: Locator;
  if (name === null) found = UNLABELLED[id]!(page);
  else if (kind === 'date') found = page.getByLabel(name, { exact: true });
  else if (kind === 'other') throw new Error(`No way to find "${id}"`);
  // Row checkboxes are named after their row: "Select Ana Torres".
  else found = page.getByRole(kind, { name, exact: kind !== 'checkbox' });
  return found.filter({ visible: true }).first();
}

async function perform(page: Page, step: Step) {
  if ('click' in step) await locate(page, step.click).click();
  else if ('fill' in step) await locate(page, step.fill).fill(step.example);
  else if ('select' in step) await locate(page, step.select).selectOption({ label: step.option });
  else if ('waitFor' in step) await locate(page, step.waitFor).waitFor();
  else await page.goto(new URL(step.goto, page.url()).href);
}

const target = (step: Step) =>
  'click' in step ? step.click : 'fill' in step ? step.fill : 'select' in step ? step.select : undefined;

// Each part runs in its own file with its own server, so the parts run in parallel.
export function demoSuite(app: 'react' | 'html', part: 'admin' | 'viewer' | 'behaviour') {
  describe(`${app} demo, ${part}`, () => {
    let server: ViteDevServer;
    let browser: Browser;
    let context: BrowserContext;
    let page: Page;
    let base: string;
    let errors: string[];

    beforeAll(async () => {
      const root = fileURLToPath(new URL(`../${app}`, import.meta.url));
      server = await createServer({
        root,
        configFile: `${root}/vite.config.ts`,
        logLevel: 'error',
        server: { host: '127.0.0.1', port: 0 },
      });
      await server.listen();
      const address = server.httpServer!.address();
      if (typeof address !== 'object' || !address) throw new Error('The server has no port');
      base = `http://127.0.0.1:${address.port}`;
      browser = await chromium
        .launch({ channel: 'chrome' })
        .catch(() => chromium.launch({ channel: 'msedge' }));
      // One context per file keeps the page's modules cached between tests.
      context = await browser.newContext();
      // Vite compiles modules on the first visit; that start-up is not part of any test.
      const warmUp = await context.newPage();
      await warmUp.goto(`${base}/users`);
      await warmUp.getByRole('cell', { name: 'Ana Torres', exact: true }).waitFor();
      await warmUp.close();
    }, 30_000);

    afterAll(async () => {
      await browser?.close();
      await server?.close();
    });

    beforeEach(async () => {
      await fetch(`${base}/api/__reset`, { method: 'POST' });
      page = await context.newPage();
      page.setDefaultTimeout(WAIT);
      errors = [];
      page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
      page.on('pageerror', (error) => errors.push(error.message));
    });

    afterEach(async () => {
      await page.close();
      expect(errors).toEqual([]);
    });

    async function open(path: string, role: string) {
      await page.goto(`${base}${path}?role=${role}`);
      await page.getByRole('heading', { level: 1 }).waitFor();
      if (path === '/users') await page.getByRole('cell', { name: 'Ana Torres', exact: true }).waitFor();
    }

    async function expectNothingHidden() {
      for (const entry of answerKey.filter((e) => e.status !== 'reachable')) {
        expect(await page.getByText(entry.name!).count(), entry.id).toBe(0);
      }
    }

    async function reach(entry: AnswerEntry, role: string) {
      const control = controls.get(entry.id);
      expect(control, `${entry.id} has no reaching procedure`).toBeDefined();
      await open(control!.screen.path, role);
      const allowed = entry.roles.includes(role);
      for (const step of control!.reach ?? []) {
        const id = target(step);
        // A role without access stops where the path to the control ends.
        if (!allowed && id && (await locate(page, id).count()) === 0) break;
        await perform(page, step);
      }
      const found = locate(page, entry.id);
      if (allowed) await found.waitFor();
      else expect(await found.count()).toBe(0);
      await expectNothingHidden();
    }

    if (part !== 'behaviour') {
      const role = part;
      for (const entry of answerKey.filter((e) => e.status === 'reachable')) {
        const verb = entry.roles.includes(role) ? 'shows' : 'does not show';
        test(`${verb} ${entry.id} to ${role}`, () => reach(entry, role));
      }
      return;
    }

    test.each(ROLES)('never shows plan-only or unused controls on any page to %s', async (role) => {
      for (const screen of screens) {
        await open(screen.path, role);
        await expectNothingHidden();
      }
      await open('/reports', role);
      await locate(page, 'reports.run').click();
      await locate(page, 'reports.download').waitFor();
      await expectNothingHidden();
    });

    test.each(flows)('completes the flow $id with the expected writes', async (flow) => {
      await open(flow.start, flow.role);
      for (const step of flow.steps) await perform(page, step);
      await locate(page, flow.expect.visible!).waitFor();
      const writes = flow.steps.filter((step) => 'effect' in step && step.effect === 'write').length;
      expect(await (await fetch(`${base}/api/__stats`)).json()).toEqual({ writes });
    });

    test('keeps the role while navigating and denies settings to a viewer', async () => {
      await open('/users', 'viewer');
      await locate(page, 'nav.reports').click();
      await page.getByRole('heading', { name: 'Reports' }).waitFor();
      expect(new URL(page.url()).search).toBe('?role=viewer');
      await page.goBack();
      await page.getByRole('heading', { name: 'Users' }).waitFor();
      await open('/settings', 'viewer');
      await page.getByText('You do not have access').waitFor();
    });

    test('moves focus into dialogs and menus and returns it on Escape', async () => {
      await open('/users', 'admin');
      const focused = () => page.evaluate(() => document.activeElement?.textContent || document.activeElement?.closest('label')?.textContent);
      for (const [opener, inside] of [['users.new', 'Name'], ['users.edit', 'Name'], ['users.deactivate', 'Keep active'], ['users.export', 'CSV']] as const) {
        await locate(page, opener).focus();
        await page.keyboard.press('Enter');
        await expect.poll(focused, { timeout: WAIT }).toBe(inside);
        await page.keyboard.press('Escape');
        await expect.poll(focused, { timeout: WAIT }).toBe(controls.get(opener)!.name);
        expect(await page.getByRole('dialog').count()).toBe(0);
      }
    });

    test('offers the unlabelled help icon to the keyboard without a name', async () => {
      await open('/reports', 'admin');
      const icon = locate(page, 'reports.help');
      expect(await icon.ariaSnapshot()).not.toContain('button');
      expect(await icon.evaluate((node) => [node.textContent?.trim(), node.getAttribute('aria-label'), node.getAttribute('title')])).toEqual(['', null, null]);
      await icon.focus();
      await page.keyboard.press('Enter');
      await locate(page, 'reports.help.close').waitFor();
      await page.keyboard.press('Escape');
      expect(await locate(page, 'reports.help.close').count()).toBe(0);
    });

    test('deactivates the selected users and undoes a creation', async () => {
      await open('/users', 'admin');
      await locate(page, 'users.select').check();
      await locate(page, 'users.deactivate-selected').click();
      await locate(page, 'users.deactivate.confirm').click();
      await page.getByRole('status').filter({ hasText: '1 users were deactivated' }).waitFor();
      for (const step of controls.get('users.undo')!.reach!) await perform(page, step);
      await locate(page, 'users.undo').click();
      await page.getByRole('status').filter({ hasText: 'removed' }).waitFor();
      expect(await page.getByRole('cell', { name: 'Elena Vidal' }).count()).toBe(0);
    });

    test('has no horizontal overflow at 375 px', async () => {
      await page.setViewportSize({ width: 375, height: 700 });
      const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      for (const screen of screens) {
        await open(screen.path, 'admin');
        expect(await fits(), screen.path).toBe(true);
      }
      await open('/users', 'admin');
      await locate(page, 'users.new').click();
      expect(await fits(), 'dialog').toBe(true);
    });

    test('rejects invalid requests to the API', async () => {
      const send = async (method: string, path: string, body?: string) =>
        (await fetch(`${base}${path}`, { method, ...(body ? { body } : {}) })).status;
      expect(await send('POST', '/api/users', '{"name":"","email":"x","role":"Admin"}')).toBe(400);
      expect(await send('POST', '/api/users', '{"name":"Ana","email":"ana@example.com","role":"Admin"}')).toBe(409);
      expect(await send('POST', '/api/users', 'not json')).toBe(400);
      expect(await send('PATCH', '/api/users/99', '{}')).toBe(404);
      expect(await send('POST', '/api/users/bulk-deactivate', '{"ids":[]}')).toBe(400);
    });
  });
}
