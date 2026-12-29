// One replay: a fresh isolated page, taken along a path of actions.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser, BrowserContext, ElementHandle, Page, Request, Locator } from 'playwright';
import { UserError, type Project } from '../config.ts';
import { INPUT_KINDS, ROLE_KINDS, TAG_KINDS, holding } from '../kinds.ts';
import { collect, formState, popups, watch, type Brief, type List, type Message, type Seen, type PageRecord } from './in-page.ts';
import { namesOf, ownName, type Records } from './records.ts';
import { isLayout, keyOf, routeOf, screenPath } from './identity.ts';
import { plain } from './ladder.ts';
import { guard, type BlockedLog, type CachedResponse } from './safety.ts';
import { constraints, NO_RULES, scoped, type SourceRules } from '../scan/constraints.ts';
import { normalise } from '../kinds.ts';
import { pool, Judging, type Became, type Values } from './judge.ts';
import { checks, tied } from './ladder.ts';
import { blamed, complaints, ladder, matches, NOTHING, related, spaceOf, type About, type FormState } from './answers.ts';
import { learn, meeting, meets, type Facts } from './facts.ts';
import { givenValue, isSearch, valueFor, valuesAt, type Filled, writtenAs } from './values.ts';

export interface Action {
  // "complete" fills the form of a button and presses it; it is replaced by the steps it took.
  type: 'click' | 'fill' | 'select' | 'complete';
  key: string;
  value?: string;
  // Which row of a repeated control, by a text of it.
  row?: string;
  // The screen and dialog that the same move on another record led to, which this one counts as.
  like?: { path: string; layer: string | null };
  // Where the control was, for when its name changes with the data.
  at?: { kind: string; locator: string };
}

// What the source says of the values of a project, read once.
const sources = new WeakMap<Project, Promise<SourceRules>>();
const sourceOf = (project: Project) => {
  if (!sources.has(project)) sources.set(project, constraints(project).catch(() => NO_RULES));
  return sources.get(project)!;
};
// What a run has learned of its forms, whatever path or role met them: those that no value got
// through, with whether they reacted at all, and the values that got through one after others were
// refused, by button and field.
interface Learned {
  refused: Map<string, boolean>;
  accepted: Map<string, string | null>;
}
const learned = new WeakMap<Project, Learned>();
const learnedBy = (project: Project) => {
  if (!learned.has(project)) learned.set(project, { refused: new Map(), accepted: new Map() });
  return learned.get(project)!;
};
const remembered = (route: string, button: string, field: string) => JSON.stringify([route, button, field]);

// How many times a form that is refused is given other values, and how many once it is known not to
// take any, or signs someone in.
const ROUNDS = 30;
const FEW_ROUNDS = 3;
// A form known to take nothing gets this many more, when it says why; one that says nothing, none.
const ROUNDS_AGAIN = 2;
// How many tries for each field a form that shows no reaction at all gets, and a few over.
const MUTE_TRIES = 4;
const MUTE_SPARE = 3;

export interface Snapshot {
  // The rows and cards that hold the text that was asked for.
  records?: PageRecord[];
  path: string;
  // Where the page is, when "path" says where the first record of its kind led.
  address?: string;
  // The tabs that are selected.
  tab?: string;
  title: string;
  controls: (Seen & { key: string })[];
  messages: Message[];
  // The buttons and links that came with messages since the page was loaded, in order.
  brief?: Brief[];
  lists: List[];
  // What a replay did, action by action, and what the page showed while a form was being completed.
  taken?: Action[];
  // A form that took none of the values tried on it.
  // "checks" tells, field by field, what became of the checks its source has for it.
  rejected?: { button: string; error: string; signIn?: boolean; checks?: string };
  // "path" is given where the way there is not the first steps of what was taken.
  states?: { steps: number; path?: Action[]; snapshot: Snapshot }[];
  // Each form that was completed: what it asked, and why it did not move on, if it did not.
  forms?: { key: string; asked: string[]; rejected?: NonNullable<Snapshot['rejected']> }[];
  // The session the role started with is gone: what shows now is not the role's.
  signedOut?: boolean;
  // What was really done on the page to get here, where it is more than what was taken says.
  trace?: Action[];
}

// What a form asks for. A search box is not part of what a form sends.
export const isField = (control: Seen) =>
  (control.kind === 'textbox' && !isSearch(control)) ||
  control.kind === 'date' ||
  control.picker === true ||
  control.kind === 'combobox' ||
  control.kind === 'checkbox' ||
  control.inputType === 'radio';

const TABLES = { roleKinds: ROLE_KINDS, inputKinds: INPUT_KINDS, tagKinds: TAG_KINDS };

export interface Role {
  name: string;
  query: Record<string, string>;
  storageState?: string | undefined;
}

export interface Replay {
  // What is known of the records, shared by all that replay.
  records?: Records;
  // A script for the page to run before the app's own.
  init?: () => void;
  // Looks further at the page the path ends on. With it, only what reads is let out.
  inspect?: (at: { page: Page; settle: () => Promise<boolean>; read: () => Promise<Snapshot> }) => Promise<void>;
  // Told of each request that would have changed data and was stopped for it.
  refused?: () => void;
  // Other values than the first ones tried on forms.
  variant?: number | undefined;
  project: Project;
  browser: Browser;
  role: Role;
  blocked: BlockedLog;
  cache: Map<string, CachedResponse>;
  // Awaited before a request or message that may change the app's data goes out.
  beforeWrite?: () => Promise<void>;
  // Which screen an address shows.
  shape?: (path: string) => string;
  // Waits inside the page and runs the page's clock and animations faster.
  fast?: boolean;
}


interface Stored {
  name: string;
  value: string;
}

// Runs before the app's own scripts. What is kept for the tab is not in what Playwright saves, so
// "sessionStorage" is written beside "localStorage" when the session is saved.
function putStored(origins: { origin: string; localStorage?: Stored[]; sessionStorage?: Stored[] }[]) {
  const mine = origins.find((item) => item.origin === location.origin);
  // Once for each tab: what the app removes afterwards, such as on signing out, stays removed.
  if (!mine || sessionStorage.getItem('uiatlas.session')) return;
  for (const { name, value } of mine.localStorage ?? []) localStorage.setItem(name, value);
  for (const { name, value } of mine.sessionStorage ?? []) sessionStorage.setItem(name, value);
  sessionStorage.setItem('uiatlas.session', 'restored');
}

// Playwright's own way to restore local storage loads a page for every new context, which is most
// of the time a context takes. Cookies and local storage can be put in place without it.
async function savedSession(file: string) {
  const state = JSON.parse(await readFile(file, 'utf8')) as {
    cookies?: Parameters<BrowserContext['addCookies']>[0];
    origins?: { origin: string; localStorage?: Stored[]; sessionStorage?: Stored[]; indexedDB?: unknown }[];
  };
  if (state.origins?.some((origin) => origin.indexedDB)) {
    const tab = state.origins.map(({ origin, sessionStorage }) => ({ origin, sessionStorage: sessionStorage ?? [] }));
    return { options: { storageState: file }, apply: (context: BrowserContext) => context.addInitScript(putStored, tab), restore: async () => {} };
  }
  return {
    options: {},
    restore: (context: BrowserContext) => context.addCookies(state.cookies ?? []),
    async apply(context: BrowserContext) {
      await context.addCookies(state.cookies ?? []);
      await context.addInitScript(putStored, state.origins ?? []);
    },
  };
}

// The names of what a page keeps between visits, among which is what says who is signed in.
async function keptSession(context: BrowserContext, page: Page) {
  const cookies = (await context.cookies().catch(() => [])).filter((cookie) => cookie.value).map((cookie) => `cookie ${cookie.name}`);
  const stored = await page.evaluate(() => Object.keys(localStorage).filter((name) => localStorage.getItem(name))).catch(() => []);
  const forTab = await page.evaluate(() => Object.keys(sessionStorage).filter((name) => name !== 'uiatlas.session' && sessionStorage.getItem(name))).catch(() => []);
  const names = new Set([...cookies, ...stored.map((name) => `stored ${name}`), ...forTab.map((name) => `kept for the tab ${name}`)]);
  return { names, gone: (now: { names: Set<string> }) => [...names].some((name) => !now.names.has(name)) };
}

const idle = (): Network => ({ inflight: new Set(), last: 0, held: 0, writes: [] });

// Keeps what a page has on the way, for the wait until it is still.
function tracked(page: Page, network: Network) {
  page.on('request', (request) => {
    network.inflight.add(request);
    network.last = Date.now();
  });
  const done = (request: Request) => {
    network.inflight.delete(request);
    network.last = Date.now();
  };
  page.on('requestfinished', done);
  page.on('requestfailed', done);
}

// Where a visit to a route ends for whoever the context now is, in a page of its own.
async function landsOn(run: Replay, context: BrowserContext, from: Page, route: string, shape: (path: string) => string) {
  const other = await run.browser.newContext({ serviceWorkers: 'block', acceptDownloads: false, storageState: await context.storageState() });
  try {
    await guard(other, run.project, run.blocked, run.cache, run.beforeWrite);
    const { origin } = new URL(from.url());
    await other.addInitScript(putStored, [{ origin, sessionStorage: await from.evaluate(() => Object.entries(sessionStorage).filter(([name]) => name !== 'uiatlas.session').map(([name, value]) => ({ name, value }))) }]);
    await other.addInitScript(watch);
    const page = await other.newPage();
    const network = idle();
    tracked(page, network);
    await page.goto(new URL(route, run.project.baseUrl).href, { timeout: 15_000 });
    // A redirect made by the app's own code takes a moment, waited for as at a first look at a route.
    await settled(page, network);
    await sleep(LATE_REVEAL);
    await settled(page, network);
    return shape(routeOf(page.url()));
  } finally {
    await other.close();
  }
}

// A fresh isolated page for one role, behind the safety guard.
export async function openPage(run: Replay) {
  const { project, role } = run;
  const saved = role.storageState ? await savedSession(resolve(project.dir, role.storageState)) : undefined;
  const context = await run.browser.newContext({ serviceWorkers: 'block', acceptDownloads: false, ...saved?.options });
  try {
    await saved?.apply(context);
    const network = idle();
    const beforeWrite =
      run.beforeWrite &&
      (async () => {
        network.held++;
        try {
          await run.beforeWrite!();
        } finally {
          network.held--;
          network.last = Date.now();
        }
      });
    await guard(context, project, run.blocked, run.cache, beforeWrite);
    if (run.refused) {
      // Whatever "writes" says: routes set later are asked first.
      await context.route('**/*', (route) => {
        if (['GET', 'HEAD'].includes(route.request().method())) return route.fallback();
        run.refused!();
        return route.abort('blockedbyclient');
      });
      await context.routeWebSocket(/.*/, (socket) => void socket.close());
    }
    if (run.init) await context.addInitScript(run.init);
    if (run.fast) await context.addInitScript(hurry, HURRY);
    await context.addInitScript(watch);
    const page = await context.newPage();
    if (run.fast) {
      const debug = await context.newCDPSession(page);
      await debug.send('Animation.enable');
      await debug.send('Animation.setPlaybackRate', { playbackRate: PLAYBACK });
    }
    context.on('page', (other) => void other !== page && other.close().catch(() => {}));
    page.on('dialog', (dialog) => void dialog.dismiss().catch(() => {}));
    tracked(page, network);
    const writing = (request: Request) => !['GET', 'HEAD', 'OPTIONS'].includes(request.method());
    page.on('response', (response) => void (writing(response.request()) && network.writes.push(response.status())));
    // One that was blocked counts as taken: the form let it through.
    page.on('requestfailed', (request) => void (writing(request) && network.writes.push(0)));
    const settle = () => (run.fast ? settledWithin : settled)(page, network);
    const addressOf = (route: string) => {
      const address = new URL(route, project.baseUrl);
      for (const [key, value] of Object.entries(role.query)) address.searchParams.set(key, value);
      return address;
    };
    const goto = async (route: string) => {
      const address = addressOf(route);
      // Once more if it does not load: nothing has been done on the page yet, and a busy machine or a
      // server that is still building can take that long once.
      const load = () => page.goto(address.href, { timeout: 15_000 });
      // Where only what follows the "#" differs the page would stay, with all that was opened on it.
      if (address.hash && page.url().split('#')[0] === address.href.split('#')[0]) await page.goto('about:blank');
      await load().catch((error: Error) => (error.name === 'TimeoutError' ? load() : Promise.reject(error)));
      await settle();
      // Where the app sends a fresh page is not an action that failed to show.
      await page.evaluate(() => ((window as any).__uiatlas.stale = false));
    };
    // Changes the address as the app's own links do, without loading anything again.
    goto.within = async (route: string) => {
      const address = addressOf(route);
      await page.evaluate((to) => {
        history.pushState({}, '', to);
        dispatchEvent(new PopStateEvent('popstate', { state: {} }));
        if (location.hash) dispatchEvent(new HashChangeEvent('hashchange'));
      }, `${address.pathname}${address.search}${address.hash}`);
      await arrived(page, settle);
    };
    // Puts what is kept between visits back as the role started with it, for the next load.
    const restore = async () => {
      await page.evaluate(() => {
        localStorage.clear();
        sessionStorage.clear();
      });
      await context.clearCookies();
      await saved?.restore(context);
    };
    return { context, page, settle, goto, network, restore };
  } catch (error) {
    await context.close();
    throw error;
  }
}

// A page taken along a path of actions that can be taken further, or started on another path.
export async function openSession(run: Replay) {
  const shape = run.shape ?? screenPath;
  let judging: Judging | undefined;
  const { context, page, settle, goto, network, restore } = await openPage(run);
  try {
    const source = await sourceOf(run.project);
    let route = '';
    let session: Awaited<ReturnType<typeof keptSession>> | undefined;
    let landed = '';
    let signedOut = false;
    let forms: NonNullable<Snapshot['forms']> = [];
    // The layout control that opened each dialog or menu now on the page.
    let openers = new Map<string, string>();
    // The usual wording of each column: a search that leaves one row does not change what it is.
    let columns = new Map<string, string>();
    const facts = run.records && ((path: string) => run.records!.of(path, shape));
    const read = async () => {
      const seen = await look(page, false, undefined, shape);
      run.records?.learn(seen.controls);
      return seen;
    };
    let snapshot: Snapshot;
    let taken: Action[] = [];
    let rejected: Snapshot['rejected'];
    let lastDated: string | undefined;
    // Which of the controls of its key each action used.
    const where = new WeakMap<Action, string>();
    // Of the radios of one group only the last one clicked counts.
    const grouped = new WeakMap<Action, string>();
    let states: NonNullable<Snapshot['states']> = [];
    // What a field showed under the pointer, which no later page may show again.
    let revealed = new Map<string, Snapshot>();
    let alias: Alias = { paths: new Map(), layers: new Map() };
    const find = (key: string, action?: Action) => {
      // Of the rows of a repeated control, the one asked for, or else one where it can be used.
      let same = snapshot.controls.filter((control) => control.key === key);
      // A name that holds data may have changed with it: the control is still where it was.
      if (!same.length && action?.at) same = snapshot.controls.filter((c) => c.kind === action.at!.kind && c.locator === action.at!.locator);
      if (action?.row !== undefined) same = same.filter((control) => control.row?.text.includes(action.row!));
      const target = same.find((control) => !control.disabled) ?? same[0];
      if (!target) throw new Error('the control was no longer there');
      return target;
    };
    const valuesHere = () => valuesAt(run.project.values, routeOf(page.url()));
    // The values given so far, by the names the source has for them.
    let held: Values = {};
    // What the source says of the screen that the form being completed is on.
    let scope = source;
    // What a group of radios or toggle buttons is called stands for the name of the value it holds.
    const keysOf = (field: Seen) =>
      [field.spec?.key, ...[field.name, field.spec?.group, field.inputType === 'radio' ? field.spec?.key : ''].flatMap((name) => (name ? (scope.labels.get(normalise(name)) ?? []) : []))].filter(
        (name): name is string => !!name,
      );
    const take = async (action: Action, given?: Seen & { key: string }) => {
      // What a date field shows only under the pointer is shown by putting it there again.
      if (!given && lastDated && !snapshot.controls.some((control) => control.key === action.key)) await reveal(lastDated);
      // A page may still be bringing what it shows, such as code it asks for after its frame is drawn:
      // what was there on the way here is waited for.
      const there = () =>
        snapshot.controls.some((c) => c.key === action.key || (!!action.at && c.kind === action.at.kind && c.locator === action.at.locator));
      for (let wait = 0; !given && wait < 15 && !there(); wait++) {
        await sleep(200);
        await refresh();
      }
      const target = given ?? find(action.key, action);
      if (action.type === 'fill' && /^\d{4}-\d\d-/.test(action.value ?? '')) lastDated = action.key;
      const before = new Set(snapshot.controls.map((control) => control.layer));
      const named = (layer: string) => alias.layers.get(layer) ?? layer;
      where.set(action, String(snapshot.controls.filter((c) => c.key === target.key).findIndex((c) => c.index === target.index)));
      await act(page, settle, target, action);
      // A date that was typed leaves its calendar open over what comes next: it is closed, here as
      // when the value was first given, so that the same is done on every visit.
      if (action.type === 'fill' && DATE_WRITTEN.test(action.value ?? '')) {
        await arrived(page, settle);
        await closeOpened(page, settle);
      }
      // Of the radios of one group the checks ask which it is, not whether one was clicked.
      for (const name of keysOf(target)) held[name] = action.value ?? (target.inputType === 'radio' && target.name ? target.name : true);
      await arrived(page, settle);
      snapshot = await read();
      // A row that is not a link still says what the record it led to is called.
      if (target.row && shape(snapshot.path).includes(':id')) run.records?.add(snapshot.path, target.row.tags);
      const record = facts?.(snapshot.path);
      if (action.like) {
        // Where this record led stands for where the first one did.
        if (snapshot.path !== action.like.path) alias.paths.set(snapshot.path, action.like.path);
        for (const { layer } of snapshot.controls) {
          if (layer !== null && !before.has(layer) && action.like.layer !== null) alias.layers.set(layer, action.like.layer);
        }
      }
      for (const { layer: raw } of snapshot.controls) {
        if (action.type !== 'click' || raw === null || before.has(raw) || before.has(named(raw))) continue;
        // A menu or dialog opened from a row is the same one for every row, whatever record it names.
        if (!alias.layers.has(raw)) {
          // What the buttons of the row say, such as "Register", is not what the record is called.
          const texts = target.row?.tags.filter((tag) => !tag.button && tag.text !== target.name).map((tag) => tag.text) ?? [];
          const common = withoutRecord(raw, [...texts, ...(record ? namesOf(record) : [])]);
          if (common !== raw) alias.layers.set(raw, common);
        }
        const layer = named(raw);
        if (isLayout(action.key)) openers.set(layer, action.key);
        else openers.delete(layer);
      }
      // What was kept to stay signed in is gone, and a fresh visit no longer lands where it did.
      if (action.type === 'click' && session && !signedOut && session.gone(await keptSession(context, page))) {
        signedOut = (await landsOn(run, context, page, route, shape)) !== landed;
      }
      snapshot = { ...keyed(snapshot, openers, columns, shape, alias, facts), ...(signedOut ? { signedOut } : {}) };
      taken.push(action);
    };
    const refresh = async () => (snapshot = { ...keyed(await read(), openers, columns, shape, alias, facts), ...(signedOut ? { signedOut } : {}) });
    // Puts the pointer over a field and looks again. False when the field is not there.
    const reveal = async (key: string) => {
      const field = snapshot.controls.find((control) => control.key === key);
      if (!field) return false;
      await (await elementAt(page, field.index)).hover({ timeout: 1000 }).catch(() => {});
      await refresh();
      return true;
    };
    let checkedAs = new Map<string, Became>();
    // The values of the ladder of a field, those its checks take first.
    const rungs = (field: Seen, about: About, earlier: Filled[]) => {
      if (field.options) return checked(field, field.options.filter((option) => !option.empty).map((option) => option.label), about);
      // How the source says the control writes a date, where the field does not say.
      const keys = keysOf(field).map((name) => name.toLowerCase());
      const written = scope.rules.find((rule) => rule.written && checks(rule, keys))?.written;
      const told: Seen = written && !writtenAs(field) ? { ...field, spec: { ...field.spec!, hint: written } } : field;
      return checked(told, ladder(told, scope, about, earlier), about);
    };
    // What refusals have said each field has to be.
    let learned = new Map<string, Facts>();
    const checked = async (field: Seen, given: string[], about: About) => {
      const known = learned.get((field as Seen & { key: string }).key);
      const made = known && !field.options ? meeting(known, given) : [];
      const list = made.length ? made : given;
      const keys = keysOf(field);
      const lower = keys.map((name) => name.toLowerCase());
      const own = scope.rules.filter((rule) => checks(rule, lower));
      const rules = own.length ? own : tied(scope, [], field.name, about.said);
      const judges = rules.flatMap((rule) => rule.judges);
      if (!judges.length) return list;
      const keep = made.length ? (value: string) => meets(known!, value) : undefined;
      const tell = (became: Became) => checkedAs.set((field as Seen & { key: string }).key, became);
      const ordered = await (judging ??= new Judging(context.browser()!)).order(judges, keys, list, held, field.options ? 'choice' : spaceOf(field), keep, tell);
      // What the checks of the source take may still be what was refused.
      return made.length ? meeting(known!, ordered) : ordered;
    };
    // A field of a form, whose popup is not wanted once it has its value.
    const give = async (action: Action, field: Seen & { key: string }) => {
      const had = new Set(snapshot.controls.map((control) => control.key));
      const bare = action.value === undefined ? [] : await shownLines(field);
      await take(action, field);
      if (action.type !== 'click' && (await closeOpened(page, settle))) await refresh();
      const now = action.value === undefined ? undefined : snapshot.controls.find((control) => control.key === field.key);
      if (now) showing.set(field.key, (await shownLines(now)).filter((line) => !bare.includes(line)));
      const came = snapshot.controls.filter((control) => isField(control) && !had.has(control.key)).map((control) => control.key);
      // Kept with every value given so far, since a later one may take these fields away again.
      if (came.length) appeared.push({ came, path: taken.filter((step) => !(step.type === 'click' && step.key === completing)), snapshot });
    };
    let completing: string | undefined;
    let appeared: { came: string[]; path: Action[]; snapshot: Snapshot }[] = [];
    // What giving a value made each field show. A list drawn over an empty box, or a button that opens
    // a calendar, is not empty though nothing was typed in it.
    let showing = new Map<string, string[]>();
    const shownLines = async (field: Seen) =>
      // Null where the page changed under it.
      ((await (await elementAt(page, field.index))?.evaluate(shownBy).catch(() => '')) ?? '').split('\n').map((line) => line.trim()).filter(Boolean);
    const holdsChoice = async (field: Seen & { key: string }) => {
      const given = showing.get(field.key);
      if (!given?.length || (field.kind !== 'combobox' && field.kind !== 'button' && !field.picker)) return false;
      const now = await shownLines(field);
      return given.some((line) => now.includes(line));
    };
    // Fills what is empty, one field at a time, since a value may bring up further fields. Boxes
    // that need not be ticked are ticked only when the button waits for one of them.
    const fill = async (key: string) => {
      const tried = new Set<string>();
      const filled: Filled[] = [];
      const { accepted } = learnedBy(run.project);
      const before = (field: { key: string }) => accepted.get(remembered(route, key, field.key));
      for (let round = 0; round < 30; round++) {
        // What filled a field may also have taken the button away.
        const button = snapshot.controls.find((control) => control.key === key);
        if (!button) return;
        let open = snapshot.controls.filter(
          (field) => field.form === button.form && isField(field) && !field.disabled && !field.filled && !tried.has(`${field.key} ${field.locator}`),
        );
        const holding = await Promise.all(open.map(holdsChoice));
        open = open.filter((_, index) => !holding[index]);
        // Another try at a form ticks the boxes that need not be, and picks another radio of a group.
        const other = run.variant ?? 0;
        const wanted = open.filter((item) => item.kind !== 'checkbox' || item.required || other % 2 === 1 || before(item) !== undefined);
        const radios = wanted[0]?.inputType === 'radio' ? wanted.filter((item) => item.inputType === 'radio') : [];
        const asked = radios.find((item) => isAsked(item, valuesHere()));
        const field = (radios.length ? (asked ?? radios.find((item) => before(item) !== undefined) ?? radios[other % radios.length]) : wanted[0]) ?? (button.disabled ? open[0] : undefined);
        if (!field) break;
        tried.add(`${field.key} ${field.locator}`);
        // One choice of a group is enough, whatever the page shows of which it was.
        if (field.inputType === 'radio' && field.spec?.key) for (const item of radios) if (item.spec?.key === field.spec.key) tried.add(`${item.key} ${item.locator}`);
        const known = run.variant ? undefined : before(field);
        const action: Action | undefined =
          typeof known === 'string' && givenValue(field, valuesHere()) === undefined
            ? { type: field.options || field.kind === 'combobox' ? 'select' : 'fill', key: field.key, value: known }
            : await filling(page, settle, field, filled, valuesHere(), scope, other, rungs);
        if (!action) {
          // Looking for choices may have changed the page, and with it where each element is.
          snapshot = keyed(await look(page, false, undefined, shape), openers, columns, shape, alias);
          continue;
        }
        // Looking for choices looks at the page again, and with it where each element is.
        if (field.kind === 'combobox' || field.picker) await refresh();
        try {
          await give(action, snapshot.controls.find((control) => control.key === field.key) ?? field);
        } catch (error) {
          // What was remembered may no longer be offered.
          if (typeof known === 'string') {
            accepted.delete(remembered(route, key, field.key));
            tried.delete(`${field.key} ${field.locator}`);
            await refresh();
            continue;
          }
          // A field that does not take its value in time is left, and the form sent without it.
          if ((error as Error).name !== 'TimeoutError') throw error;
          await refresh();
          continue;
        }
        if (action.value !== undefined) filled.push({ name: field.name ?? '', type: field.inputType ?? field.kind, value: action.value });
        // A date field may offer to empty itself, only while the pointer is over it.
        const dated = field.kind === 'date' || field.picker || /^\d{4}-\d\d-/.test(action.value ?? '');
        if (dated && (await reveal(field.key))) revealed.set(field.key, snapshot);
        states.push({ steps: taken.length, snapshot });
      }
    };
    const fieldsOf = (key: string) => {
      const button = snapshot.controls.find((control) => control.key === key);
      return button ? snapshot.controls.filter((field) => field.form === button.form && isField(field) && !field.disabled) : [];
    };
    const stateOf = (fields: Seen[]) => page.evaluate(formState, fields.map((field) => field.index));

    // Fills a form and presses its button. A form that stays as it was, or says what is wrong, gets
    // other values, field by field.
    const complete = async (key: string) => {
      completing = key;
      scope = scoped(source, snapshot.controls.flatMap((control) => control.name ?? []));
      // Told apart by what it asks, since the same button may send one step of a wizard after another.
      const asks = new Set<string>();
      const note = () => {
        for (const field of fieldsOf(key)) asks.add(field.key);
      };
      note();
      // What was done before this form: it is recorded as it was.
      const start = taken.length;
      // What each field, and the form, show before anything is given.
      // A field is told by its name and which of that name it is, wherever it has moved to.
      const identity = (field: Seen) => {
        const own = (field as Seen & { key: string }).key;
        const alike = fieldsOf(key).filter((other) => (other as Seen & { key: string }).key === own);
        return `${own} ${Math.max(0, alike.findIndex((other) => other.locator === field.locator))}`;
      };
      const empty = fieldsOf(key);
      const clean = empty.length ? await stateOf(empty) : { fields: [], lines: [], alerts: [] };
      const pristine = new Map(empty.map((field, index) => [identity(field), new Set(clean.fields[index]!.text.split(' | ').filter(Boolean))]));
      await fill(key);
      if (!snapshot.controls.some((control) => control.key === key)) return;
      note();
      const asked = [...asks].sort();
      const fields = fieldsOf(key);
      // The same form asks the same things in the same places. A message may be added to a label, and
      // one shown above the fields moves them all: then what was given is still in them.
      const sameForm = (list: Seen[]) =>
        list.length === fields.length &&
        list.every((field, index) => {
          const [now, then] = [field.name ?? '', fields[index]!.name ?? ''];
          if (field.kind !== fields[index]!.kind || !(now.startsWith(then) || then.startsWith(now))) return false;
          return field.locator === fields[index]!.locator || (now !== '' && (field.filled || !fields[index]!.filled));
        });
      const asksTheSame = (list: Seen[]) =>
        list.length === fields.length &&
        list.every((field, index) => field.kind === fields[index]!.kind && field.name === fields[index]!.name) &&
        list.some((field) => field.filled);
      const initial = await stateOf(fields);
      let before = initial;
      let known = new Map<string, number>();
      // The fields the form had when it was last pressed.
      let offered = new Set<string>();
      const press = async () => {
        offered = new Set(fieldsOf(key).map((field) => field.key));
        network.writes.length = 0;
        known = countByKey(snapshot.controls);
        if (snapshot.controls.some((control) => control.key === key && !control.disabled)) await take({ type: 'click', key });
      };
      // What the form did not take, if it did not: a request that wrote and was not refused is taken.
      const refusal = async () => {
        const sender = snapshot.controls.find((control) => control.key === key);
        if (!sender) return undefined;
        // A message that goes moves fields that have no name: where the button still cannot be
        // pressed and what was given is still there, the form did not move on.
        const stuck = sender.disabled && asksTheSame(fieldsOf(key));
        if (!sameForm(fieldsOf(key)) && !stuck) return undefined;
        if (network.writes.some((status) => status < 400)) return undefined;
        const after = await stateOf(fieldsOf(key));
        const fresh = [...after.lines.filter((line) => !before.lines.includes(line)), ...after.alerts.filter((line) => !before.alerts.includes(line))];
        const marked = after.fields.flatMap((field, index) => (field.invalid || field.text !== before.fields[index]?.text ? [index] : []));
        const same = after.lines.join() === before.lines.join();
        const disabled = snapshot.controls.some((control) => control.key === key && control.disabled);
        // Something new to use, and nothing said to be wrong: the press did its work.
        // One more of a control that was there counts too, as when a press adds to a list.
        const gained = [...countByKey(snapshot.controls)].some(([each, count]) => count > (known.get(each) ?? 0));
        // Not where the button cannot even be pressed: what was gained is then a popup or a message.
        if (gained && !disabled && !marked.some((index) => after.fields[index]!.invalid) && after.alerts.join() === initial.alerts.join()) return undefined;
        // A notice that the empty form did not have and that still stands says it was not taken.
        const standing = !gained && after.alerts.some((line) => !clean.alerts.includes(line));
        if (!fresh.length && !marked.length && !standing && !same && !disabled && !network.writes.length) return undefined;
        // What it says now that it did not before anything was pressed.
        const told = [...after.lines.filter((line) => !initial.lines.includes(line)), ...after.alerts.filter((line) => !initial.alerts.includes(line))];
        const error = [...new Set(told)].join(' ') || marked.map((index) => after.fields[index]!.text).join(' ') || 'nothing happened';
        return { error: error.slice(0, 200), after };
      };

      // Gives other values to what is wrong, and sends the form again, while there are others to try.
      // A field whose complaint went keeps its value.
      async function mend() {
        // Where the app is explored signed in, a form with a password that refuses is most likely one
        // that signs in, and invented values will not get through it.
        const signIn = run.role.storageState !== undefined && fields.length <= 3 && fields.some((field) => field.inputType === 'password');
        const { refused, accepted } = learnedBy(run.project);
        const form = JSON.stringify([route, key, asked]);
        const again = refused.get(form);
        let rounds = again !== undefined ? (again ? ROUNDS_AGAIN : 0) : signIn ? FEW_ROUNDS : ROUNDS;
        // Whether the form ever said or sent anything, or marked a field.
        let reacted = false;
        let quiet = false;
        // A button outside any form element that says nothing, marks nothing, sends nothing and can
        // still be pressed may not be refusing anything: it gets few tries.
        const mute =
          problem!.error === 'nothing happened' &&
          !network.writes.length &&
          snapshot.controls.some((control) => control.key === key && !control.disabled && !/(^| )form\b/.test(control.locator));
        if (mute) rounds = Math.min(rounds, FEW_ROUNDS);
        // The values each field has had.
        const tried = new Map<string, Set<string>>();
        const spent = new Set<string>();
        // Where nothing tells which field is wrong, one is changed at a time, and put back if that
        // did not help.
        let turn = 0;
        let guess: { undo: Action; field: string; said: string[] } | undefined;
        const last = (field: { key: string }) => taken.findLast((action) => action.key === field.key && action.value !== undefined);
        const same = (one: Seen & { key: string }, id = identity(one)) => (other: Seen & { key: string }) => other.key === one.key && identity(other) === id;
        const given = (field: Seen) => taken.findLast((action) => action.value !== undefined && action.key === (field as Seen & { key: string }).key)?.value;
        const put = async (action: Action, field: Seen & { key: string }) => {
          const now = snapshot.controls.find(same(field));
          if (!now) return false;
          if (now.inputType === 'radio') grouped.set(action, `radio ${now.form} ${now.spec?.key ?? ''}`);
          try {
            await give(action, now);
            return true;
          } catch (error) {
            // What cannot be typed or picked is one value less to try.
            await refresh();
            return false;
          }
        };
        // The next value for a field that has not been tried, if there is one.
        const next = async (field: Seen & { key: string }, about: About, others: Filled[]) => {
          if (givenValue(field, valuesHere()) !== undefined || isSet(field, valuesHere())) return undefined;
          const id = field.inputType === 'radio' ? `radio ${field.form} ${field.spec?.key ?? ''}` : identity(field);
          const had = tried.get(id) ?? new Set<string>();
          tried.set(id, had);
          const value = last(field)?.value;
          if (value !== undefined) had.add(value);
          learned.set(field.key, learn(learned.get(field.key) ?? {}, about.said, value));
          let action: Action | undefined;
          let target = field;
          if (field.options) {
            const named = plain(about.said.join(' '));
            const options = field.options.filter((option) => !option.empty && !had.has(option.label) && !option.selected);
            // An option that the message names goes first.
            const [first] = await checked(field, options.map((item) => item.label), about);
            const option = options.find((item) => named.includes(plain(item.label))) ?? options.find((item) => item.label === first);
            if (option) action = { type: 'select', key: field.key, value: option.label };
          } else if (field.inputType === 'radio') {
            const group = fieldsOf(key).filter((item) => item.inputType === 'radio' && item.spec?.key === field.spec?.key);
            for (const item of group) if (taken.some((action) => action.key === item.key)) had.add(identity(item));
            const named = plain(about.said.join(' '));
            const left = group.filter((item) => !had.has(identity(item)));
            const other = left.find((item) => item.name && named.includes(plain(item.name))) ?? left[0];
            if (other) {
              had.add(identity(other));
              target = other;
              action = { type: 'click', key: other.key };
            }
          } else if (field.kind === 'checkbox') {
            if (!field.filled) action = { type: 'click', key: field.key };
          } else if (field.kind === 'combobox' && !field.picker) {
            for (let other = 1; other <= 6 && !action; other++) {
              // A list that will not open is left as it is.
              const chosen = await filling(page, settle, snapshot.controls.find(same(field)) ?? field, others, valuesHere(), scope, other, rungs).catch(() => undefined);
              await refresh();
              if (chosen?.value === undefined) break;
              if (!had.has(chosen.value)) action = chosen;
            }
          } else {
            // What must be the same as another field is that field's value, whatever was tried before.
            // The field that repeats another comes after it: of two of a kind, the first keeps what it has
            // and the second takes it, whether or not the two are equal by now.
            const all = fieldsOf(key);
            const at = all.findIndex((other) => identity(other) === identity(field));
            const kind = (other: Seen) => (other.inputType ?? other.kind) === (field.inputType ?? field.kind);
            const [before, after] = [all.slice(0, at).filter(kind), all.slice(at + 1).filter(kind)];
            const asks = matches(about.said);
            if (asks && !before.length && after.length && about.said.every((line) => matches([line]))) return undefined;
            const source = before.length ? before.flatMap((other) => given(other) ?? []).reverse() : others.map((other) => other.value);
            const twin = asks ? source.find((other) => other !== value) : undefined;
            const option = twin !== undefined && !had.has(`= ${twin}`) ? (had.add(`= ${twin}`), twin) : (await rungs(field, about, others)).find((item) => !had.has(item));
            if (option !== undefined) action = { type: 'fill', key: field.key, value: option };
          }
          if (action?.value !== undefined) had.add(action.value);
          return action && { action, target };
        };

        // A figure that only its two buttons change is raised once, to the least figure written by it
        // that is above what it shows.
        const counted = new Set<string>();
        const raise = async () => {
          const form = snapshot.controls.find((control) => control.key === key)?.form;
          let raised = false;
          for (const button of snapshot.controls.filter((control) => control.form === form && control.key !== key && control.kind === 'button' && !control.disabled)) {
            if (counted.has(button.key)) continue;
            const counter = await (await elementAt(page, button.index))?.evaluate(counterAt).catch(() => null);
            if (!counter) continue;
            counted.add(button.key);
            // A figure in what was chosen, such as the name of an option, is no limit.
            const chosen = taken.flatMap((action) => action.value ?? []).filter((value) => /\D/.test(value));
            const around = chosen.reduce((text, value) => text.split(value).join(' '), counter.around);
            const above = (around.match(/\d+/g) ?? []).map(Number).filter((figure) => figure > counter.value);
            const presses = Math.min(above.length ? Math.min(...above) - counter.value : 1, MOST_PRESSES);
            for (let press = 0; press < presses; press++) {
              const action: Action = { type: 'click', key: button.key };
              // Each press counts: none of them stands for the others.
              grouped.set(action, `press ${button.key} ${press}`);
              const now = snapshot.controls.find((control) => control.key === button.key);
              if (!now || !(await put(action, now))) break;
              raised = true;
            }
          }
          return raised;
        };

        // Fields that the source weighs against each other are chosen together.
        const solved = new Set<string>();
        const none = { changed: new Set<string>(), all: false };
        const together = async (open: (Seen & { key: string })[], about: (index: number) => About, others: (field: Seen) => Filled[]) => {
          const typed = open.filter((field) => (field.kind === 'textbox' || field.kind === 'date' || field.options) && !field.picker && givenValue(field, valuesHere()) === undefined);
          const rulesOf = typed.map((field) => {
            const lower = keysOf(field).map((name) => name.toLowerCase());
            return scope.rules.filter((rule) => checks(rule, lower));
          });
          const across = [...new Set(scope.rules.flatMap((rule) => rule.judges).filter((judge) => judge.reads))];
          const names = typed.map((field) => keysOf(field).map((name) => name.toLowerCase()));
          const weighs = (judge: (typeof across)[number]) => names.filter((keys) => judge.reads!.some((read) => keys.includes(read.toLowerCase()))).length;
          if (!across.some((judge) => weighs(judge) > 1)) return none;
          const fields = await Promise.all(
            typed.map(async (field, at) => {
              const space = field.options ? 'choice' : spaceOf(field);
              const held = last(field)?.value;
              const made = field.options ? [] : pool(space);
              const spread = made.filter((_, index) => index % Math.ceil(made.length / 60) === 0);
              const values = [...new Set([...(held === undefined ? [] : [held]), ...(await rungs(field, about(open.indexOf(field)), others(field))).slice(0, 30), ...spread])];
              const judges = rulesOf[at]!.flatMap((rule) => rule.judges).filter((judge) => !judge.reads);
              return { keys: keysOf(field), values, judges, numeric: space === 'number' };
            }),
          );
          if (fields.some((field) => !field.values.length)) return none;
          const found = await (judging ??= new Judging(context.browser()!)).solve(across, fields, held);
          if (!found || solved.has(found.chosen.join())) return none;
          solved.add(found.chosen.join());
          const changed = new Set<string>();
          for (const [at, field] of typed.entries()) {
            const value = fields[at]!.values[found.chosen[at]!]!;
            if (value === last(field)?.value) continue;
            if (await put({ type: field.options ? 'select' : 'fill', key: field.key, value }, field)) changed.add(field.locator);
          }
          return { changed, all: found.all };
        };

        let shared = false;
        for (let round = 0; problem && round < rounds; round++) {
          const open = fieldsOf(key);
          reacted ||= problem.error !== 'nothing happened' || network.writes.length > 0;
          // Values that change nothing at all, field after field, are not going to.
          if (!reacted && round >= open.length * MUTE_TRIES + MUTE_SPARE) break;
          const { after } = problem;
          // What a field was given shows on the page too, such as the choice of a list: it says nothing.
          const values = new Set(taken.flatMap((action) => action.value ?? []));
          const found = complaints(after, initial, (field) => pristine.get(identity(field)), open, given).map((item) => ({ ...item, lines: item.lines.filter((line) => !values.has(line)) }));
          // A notice outside the form may stay on from the press before: where the fields now say
          // something, it is old.
          const old = found.some((item) => item.invalid && item.lines.length) ? before.alerts.filter((line) => !after.lines.includes(line)) : [];
          const toasts = after.alerts.filter((line) => !clean.alerts.includes(line) && !old.includes(line));
          const fresh = after.lines.filter((line) => !clean.lines.includes(line) && !initial.lines.includes(line));
          const shown = [...new Set([...fresh, ...toasts, ...found.flatMap((item) => (item.invalid ? item.lines : []))])].filter((line) => !values.has(line) && !old.includes(line));
          const spoken = plain(shown.join(' '));
          const sourced = blamed(scope, shown, open);
          const marked = open.flatMap((_, index) => (found[index]!.invalid || found[index]!.lines.length || sourced.includes(index) ? [index] : []));
          // A message that names a field may as well be about another one that goes by it.
          const named = open.flatMap((field, index) => (field.name && field.name.length > 2 && spoken.includes(plain(field.name)) ? [index] : []));
          const own = marked.length ? marked : named;
          const others = (field: Seen) =>
            open.flatMap((other): Filled[] => {
              const value = other.locator === field.locator ? undefined : given(other);
              return value === undefined ? [] : [{ name: other.name ?? '', type: other.inputType ?? other.kind, value }];
            });
          // What shows once a guess is taken back is what showed before it.
          let standing = shown;
          const about = (index: number): About => {
            const field = open[index]!;
            const lines = found[index]!.lines;
            // What is written under another field is its complaint, though it may name this one.
            const elsewhere = (line: string) => lines.length > 0 && found.some((item, other) => other !== index && item.lines.includes(line));
            const calls = field.name ? standing.filter((line) => plain(line).includes(plain(field.name!)) && !elsewhere(line)) : [];
            // What is said of no field may be said of this one.
            const said = lines.length || calls.length ? [...lines, ...calls] : standing.filter((line) => !found.some((item) => item.lines.includes(line)));
            return { said, notes: [...(pristine.get(identity(field)) ?? [])], around: after.lines };
          };
          // A guess is taken back if its field, which said nothing, now does, or if it did not lessen
          // what is said.
          if (guess) {
            const at = open.findIndex((item) => identity(item) === guess!.field);
            if (at >= 0 && (marked.includes(at) || !guess.said.some((line) => !shown.includes(line)))) {
              await put(guess.undo, open[at]!);
              standing = guess.said;
              marked.splice(0, marked.length, ...marked.filter((index) => index !== at));
              if (own.includes(at)) own.splice(own.indexOf(at), 1);
            }
            guess = undefined;
          }
          // Once nothing is said any more, what is left says nothing: it is given its own turns.
          if (!shown.length && !own.length && !quiet && !mute && round > 0 && rounds === ROUNDS) {
            quiet = true;
            rounds = Math.max(rounds, round + ROUNDS / 2);
          }
          let changed = await raise();
          // What the source settles is not then changed for what the page says of it. Where its checks
          // all pass, nothing else is changed before the press.
          const joint = await together(open, about, others);
          changed ||= joint.changed.size > 0;
          const settledAll = joint.all && joint.changed.size > 0;
          const done = new Set<string>(joint.changed);
          // Parts that must add up to a figure are not found one at a time: one takes it all.
          const total = SHARED.exec(plain(shown.join(' ')))?.[1];
          const numbers = (indices: number[]) => indices.filter((index) => spaceOf(open[index]!) === 'number');
          // Those the sentence is about: by their names, else those marked, else every number.
          const spokenOf = numbers([...open.keys()]).filter((index) => related(open[index]!, shown.filter((line) => SHARED.test(plain(line)))) > 1);
          const parts = [spokenOf, numbers(own), numbers([...open.keys()])].find((indices) => indices.length > 1) ?? [];
          const sharing = total !== undefined && !shared && parts.length > 1;
          if (sharing) {
            shared = true;
            for (const [at, index] of parts.entries()) {
              const field = open[index]!;
              done.add(field.locator);
              own.splice(0, own.length, ...own.filter((other) => other !== index));
              // Shared out evenly, the first taking what is left over.
              const each = Math.floor(Number(total) / parts.length);
              if (await put({ type: 'fill', key: field.key, value: String(at ? each : Number(total) - each * (parts.length - 1)) }, field)) changed = true;
            }
          }
          for (const index of settledAll ? [] : own) {
            const field = open[index]!;
            const group = field.inputType === 'radio' ? `radio ${field.spec?.key ?? ''}` : field.locator;
            if (done.has(group)) continue;
            done.add(group);
            const value = await next(field, about(index), others(field));
            // A list that is still wrong once all of it was tried may be right now that the rest is not
            // what it was: it is gone through again.
            if (!value && (field.options || field.kind === 'combobox' || field.inputType === 'radio')) tried.delete(field.inputType === 'radio' ? `radio ${field.form} ${field.spec?.key ?? ''}` : identity(field));
            if (value && (await put(value.action, value.target))) changed = true;
          }
          // Where only names tell, or something is said that no marked field accounts for, another
          // field is tried along with them: the one that what is said is most likely about.
          const unexplained = standing.filter((line) => !found.some((item) => item.lines.includes(line)) && !sourced.length);
          const sure = settledAll || sharing || (changed && marked.length > 0 && !unexplained.length);
          const likely = open.map((field) => related(field, unexplained));
          const speaking = [...open.keys()].filter((index) => likely[index]! > 0).sort((a, b) => likely[b]! - likely[a]!);
          // Those that it may be about have two turns for each one of the rest.
          const order = [...speaking, ...open.keys()];
          for (let step = 0, other = false; !sure && !other && step < open.length; step++) {
            const index = order[turn++ % order.length]!;
            const field = open[index]!;
            const id = identity(field);
            if (spent.has(id) || (changed && own.includes(index))) continue;
            const value = await next(field, about(index), others(field));
            if (!value) {
              if (field.kind !== 'combobox') spent.add(id);
              continue;
            }
            const held = last(field)?.value;
            other = await put(value.action, value.target);
            changed ||= other;
            if (other && held !== undefined && field.inputType !== 'radio') guess = { undo: { ...value.action, value: held }, field: id, said: standing };
          }
          // A field that another one emptied, or that the change brought up, is filled.
          const taking = taken.length;
          await fill(key);
          if (taken.length > taking) changed = true;
          if (!changed) break;
          before = await stateOf(fieldsOf(key));
          await press();
          problem = await refusal();
        }
        if (problem) return void refused.set(form, reacted);
        // What got through is where the next meeting with this form starts.
        for (const field of fieldsOf(key)) {
          const action = taken.slice(start).findLast((item) => item.key === field.key);
          if (action) accepted.set(remembered(route, key, field.key), action.value ?? null);
        }
      }
      const first = taken.length;
      await press();
      const pressed = { taken: [...taken], snapshot, states: states.length };
      let problem = await refusal();
      if (problem) await mend();
      if (problem) {
        // The path keeps what was tried first, which is what replaying it gives.
        const button = pressed.snapshot.controls.find((control) => control.key === key);
        taken.length = 0;
        taken.push(...pressed.taken);
        states.length = pressed.states;
        snapshot = pressed.snapshot;
        const signIn = fields.length <= 3 && fields.some((field) => field.inputType === 'password');
        const checks = fieldsOf(key)
          .filter((field) => field.name && !field.options && field.kind !== 'checkbox' && field.inputType !== 'radio')
          .slice(0, 12)
          .map((field) => `"${field.name}": ${checkedAs.get(field.key) ?? 'none found'}`)
          .join(', ');
        rejected = { button: button?.name ?? '', error: problem.error, ...(signIn ? { signIn } : {}), ...(checks ? { checks } : {}) };
        forms.push({ key, asked, rejected });
        return;
      }
      forms.push({ key, asked });
      // Taken at the first press: there is nothing to tidy up.
      if (taken.length === pressed.taken.length) return;
      // Only what worked is recorded: the last value of each field, where it was first given, and the
      // last press. Earlier presses, such as those of the steps before, stay as they are.
      const isPress = (action: Action) => action.type === 'click' && action.key === key;
      const earlier = taken.slice(start, first);
      // Two fields may go by one name: each is told by which of them it is too.
      const which = (action: Action) => grouped.get(action) ?? `${action.key} ${where.get(action) ?? ''}`;
      const latest = new Map(taken.slice(start).filter((action) => !isPress(action)).map((action) => [which(action), action]));
      const added = new Set(taken.slice(first).filter((action) => !isPress(action)).map(which));
      for (const action of earlier) added.delete(which(action));
      // A field that one value brought up, and the accepted ones took away, is no step of the way.
      const gone = new Set(appeared.flatMap(({ came }) => came).filter((came) => !offered.has(came)));
      const mine = [...earlier.map((action) => (isPress(action) ? action : latest.get(which(action))!)), ...[...added].map((k) => latest.get(k)!)];
      const steps = [...taken.slice(0, start), ...mine.filter((action) => !gone.has(action.key))];
      taken.length = 0;
      taken.push(...steps, { type: 'click', key });
      states.length = 0;
      // Kept at the point of the path that gave the field its value.
      for (const [field, shown] of revealed) {
        const at = taken.findIndex((action) => action.key === field);
        if (at >= 0) states.push({ steps: at + 1, snapshot: shown });
      }
      states.sort((a, b) => a.steps - b.steps);
    };
    // Forgets the path gone before and starts one at a route, by loading it or, without leaving the
    // app, by changing its address.
    const start = async (to: string, how: 'load' | 'move' = 'load', first = false) => {
      route = to;
      if (how === 'load') {
        if (snapshot) await restore();
        await goto(route);
      } else {
        // What was announced belongs to what was done before.
        await forget();
        await goto.within(route);
      }
      // The first look at a route: what arrives with its code may be shown a moment after all is still,
      // as when a framework holds back what replaces its placeholder. Later visits wait for what they use.
      if (first) {
        await sleep(run.fast ? LATE_REVEAL / HURRY : LATE_REVEAL);
        await settle();
      }
      session = run.role.storageState ? await keptSession(context, page) : undefined;
      landed = shape(routeOf(page.url()));
      signedOut = false;
      [openers, columns, revealed, held, checkedAs, learned, showing] = [new Map(), new Map(), new Map(), {}, new Map(), new Map(), new Map()];
      alias = { paths: new Map(), layers: new Map() };
      lastDated = undefined;
      scope = source;
      snapshot = keyed(await read(), openers, columns, shape, undefined, facts);
      begin([]);
    };
    const forget = () => page.evaluate(() => (window as any).__uiatlas.forget());
    // Takes the app to an address with no screen, so that what the present one holds is let go.
    const leave = () => goto.within('/uiatlas-away');
    // What is taken from here on is told as going on from these actions.
    const begin = (done: Action[]) => {
      taken = [...done];
      forms = [];
      states = [];
      appeared = [];
      rejected = undefined;
    };
    const perform = async (actions: Action[]) => {
      for (const [index, action] of actions.entries()) {
        // What earlier steps announced belongs to the paths that end in them. A hurried page takes its
        // steps before an announcement is gone, so what shows already is put aside.
        if (run.fast && index === actions.length - 1) await forget();
        await (action.type === 'complete' ? complete(action.key) : take(action));
      }
    };
    const result = (): Snapshot => {
      const last = new Set(snapshot.controls.map((control) => control.key));
      const all = [...states];
      for (const { came, path, snapshot: shown } of appeared) {
        if (came.some((key) => !last.has(key))) all.push({ steps: path.length, path, snapshot: shown });
      }
      return { ...snapshot, taken, states: all, forms, ...(rejected ? { rejected } : {}) };
    };
    const inspect = () => run.inspect?.({ page, settle, read: async () => keyed(await look(page, false, undefined, shape), openers, columns, shape, alias) });
    const close = async () => {
      await judging?.close();
      await context.close();
    };
    return { page, context, network, settle, start, leave, forget, begin, perform, result, inspect, close, refresh, current: () => snapshot };
  } catch (error) {
    await context.close();
    throw error;
  }
}

export type Session = Awaited<ReturnType<typeof openSession>>;

// One replay: a fresh isolated page, taken along a path of actions.
export async function replay(run: Replay, route: string, actions: Action[]): Promise<Snapshot> {
  const session = await openSession(run);
  try {
    await session.start(route, 'load', !actions.length);
    await session.perform(actions);
    const result = session.result();
    await session.inspect();
    return result;
  } finally {
    await session.close();
  }
}

function countByKey(controls: { key: string }[]) {
  const counts = new Map<string, number>();
  for (const { key } of controls) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
}

// The action that gives a field a plausible value, if there is one.
// Whether the values name the one of its group to choose, under what the group is called.
const isSet = (field: Seen, values: Record<string, string>) =>
  field.inputType === 'radio' && !!field.spec?.key && Object.keys(values).some((key) => normalise(key) === normalise(field.spec!.key!));
const isAsked = (field: Seen, values: Record<string, string>) =>
  isSet(field, values) && Object.entries(values).some(([key, value]) => normalise(key) === normalise(field.spec!.key!) && normalise(value) === normalise(field.name ?? ''));

async function filling(
  page: Page,
  settle: () => Promise<boolean>,
  field: Seen & { key: string },
  earlier: Filled[],
  values: Record<string, string>,
  source: SourceRules,
  other: number,
  rungs: (field: Seen, about: About, earlier: Filled[]) => Promise<string[]>,
): Promise<Action | undefined> {
  const { key } = field;
  const given = givenValue(field, values);
  if (given !== undefined) {
    if (field.kind === 'checkbox' || field.inputType === 'radio') return given === 'false' ? undefined : { type: 'click', key };
    return { type: field.options || field.kind === 'combobox' ? 'select' : 'fill', key, value: given };
  }
  if (field.options) {
    const real = await rungs(field, NOTHING, earlier);
    const option = real[other % real.length];
    return option === undefined ? undefined : { type: 'select', key, value: option };
  }
  if (field.kind === 'checkbox' || field.inputType === 'radio') return { type: 'click', key };
  if (field.picker) {
    // Only what turns out to be a calendar is given a value: a day of it.
    const opener = await elementAt(page, field.index);
    await page.evaluate(popups, { mode: 'mark' as const, element: opener });
    await opener.click({ timeout: 3000 });
    await settle();
    await seekDays(page);
    const calendar = (await daysShown(page).count()) > 0;
    await dismiss(page, settle, () => page.evaluate(popups, { mode: 'opened' as const }));
    return calendar ? { type: 'fill', key, value: valueFor({ ...field, kind: 'date' }, earlier) } : undefined;
  }
  if (field.kind !== 'combobox') {
    const list = await rungs(field, NOTHING, earlier);
    return { type: 'fill', key, value: list[other % list.length]! };
  }
  // A list made of other elements shows its choices when opened, or once something is typed.
  const element = await elementAt(page, field.index);
  let { lists } = await look(page);
  if (!lists.some((list) => list.options.length)) {
    await page.evaluate(popups, { mode: 'mark' as const, element });
    await element.click({ timeout: 3000 });
    await settle();
    ({ lists } = await look(page));
    // What opens may be a calendar: then it is a date that is given, a day of it.
    if (!lists.some((list) => list.options.length) && (await seekDays(page), await daysShown(page).count())) {
      await dismiss(page, settle, () => page.evaluate(popups, { mode: 'opened' as const }));
      return { type: 'fill', key, value: valueFor({ ...field, kind: 'date' }, earlier) };
    }
  }
  for (const text of ['a', 'e']) {
    if (lists.some((list) => list.options.length) || !(await element.evaluate(typable))) break;
    await element.fill(text, { timeout: 3000 });
    await settle();
    ({ lists } = await look(page));
  }
  const options = lists.flatMap((list) => list.options);
  const option = options[other % options.length];
  return option && { type: 'select', key, value: option.label };
}

// The text of the box around a control that holds no other one.
// As many times as a button that raises a figure is pressed, at most.
const MOST_PRESSES = 30;

const shownBy = (el: Element) => {
  let box: Element = el;
  while (box.parentElement && box.parentElement.querySelectorAll('input, select, textarea').length <= 1) box = box.parentElement;
  return (box as HTMLElement).innerText ?? '';
};

// What the figure says that this button raises: a number, or a dash, between two buttons.
const counterAt = (el: Element) => {
  const shown = el.previousElementSibling;
  const text = shown && !shown.children.length ? (shown.textContent ?? '').trim() : '';
  if (!/^(\d{1,4}|[-–—])$/.test(text) || !shown!.previousElementSibling?.matches('button, [role="button"]')) return null;
  let box: Element = el.parentElement!;
  if (box.parentElement && !box.parentElement.querySelector('input, select, textarea')) box = box.parentElement;
  return { value: Number(text) || 0, around: (box as HTMLElement).innerText ?? '' };
};

// A box that text can be typed into: a list may be drawn over one that only shows what was chosen.
const typable = (el: Element) => el instanceof HTMLInputElement && !el.readOnly && !el.disabled;

// Closes the popup that lies over a control about to be used.
async function uncover(page: Page, settle: () => Promise<boolean>, element: ElementHandle<Element>) {
  await dismiss(page, settle, () => page.evaluate(popups, { mode: 'covering' as const, element }));
}

// Closes what the last value given brought up, such as a calendar, if it is still there.
export const closeOpened = (page: Page, settle: () => Promise<boolean>) =>
  dismiss(page, settle, () => page.evaluate(popups, { mode: 'opened' as const }));

// A click elsewhere in the same form or dialog closes most popups and risks nothing. Escape is for
// those that stay, since it may also close the dialog, which is then said. True when one was open.
async function dismiss(page: Page, settle: () => Promise<boolean>, look: () => Promise<ReturnType<typeof popups>>): Promise<boolean> {
  const first = await look();
  if (!first.open || first.lost) return false;
  const opener = (await page.evaluateHandle(() => (window as any).__uiatlas.opener as Element | undefined)).asElement();
  const typed = () =>
    opener?.evaluate((el) => (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : '')) ?? Promise.resolve('');
  const value = await typed();
  // Closing it may take the value back: it is then written again without going to the field, which
  // would open the popup once more.
  const keep = async () => {
    if (!value || (await typed())) return true;
    await opener!.evaluate((el, text) => {
      const prototype = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, value);
    await settle();
    if (!(await typed())) throw new Error('closing the popup over it also cleared the field');
    return true;
  };
  if (first.point) {
    await page.mouse.click(first.point.x, first.point.y);
    await settle();
    const after = await look();
    if (!after.open) return keep();
  }
  // The key goes to what has the focus, which the click took from the field.
  await opener?.focus();
  await page.keyboard.press('Escape');
  await settle();
  if ((await look()).lost) throw new Error('closing the popup over it also closed the form or dialog');
  return keep();
}

export async function elementAt(page: Page, index: number) {
  const handle = await page.evaluateHandle((at) => (window as any).__uiatlas.elements[at] as Element, index);
  return handle.asElement() as ElementHandle<Element>;
}

// Fails with a message that says what to do when the app cannot be reached at all, or takes longer
// to answer than a server that is still building its first page.
export async function assertAnswers(project: Project, patience = 30_000) {
  try {
    await fetch(project.baseUrl, { redirect: 'manual', signal: AbortSignal.timeout(patience) });
  } catch (error) {
    if ((error as Error).name !== 'TimeoutError') throw new UserError(`The app cannot be reached at ${project.baseUrl}. Start it and try again.`);
    const seconds = Math.round(patience / 1000);
    throw new UserError(`The app took more than ${seconds} second${seconds === 1 ? '' : 's'} to answer at ${project.baseUrl}. Wait until it is ready and try again.`);
  }
}

export async function reset(project: Project) {
  const address = new URL(project.reset!.path, project.baseUrl);
  const response = await fetch(address, { method: project.reset!.method, redirect: 'error', signal: AbortSignal.timeout(5000) }).catch(
    (error: Error) => error.message,
  );
  if (typeof response === 'string') await assertAnswers(project);
  if (typeof response === 'string' || !response.ok) {
    const why = typeof response === 'string' ? response : `status ${response.status}`;
    throw new UserError(`The reset request ${project.reset!.method} ${address.href} failed (${why}). Check "reset" in config.json.`);
  }
}

// Waits for the page to be still, and fails when its address changed but what it shows did not.
export async function arrived(page: Page, settle: () => Promise<boolean>) {
  if (await settle()) return;
  throw new Error(`the address changed to ${routeOf(page.url())} but the page stayed the same`);
}

// The days of a calendar that is open.
const daysShown = (page: Page) =>
  page.locator(
    ':is(:is([role=grid], [role=dialog] table, table:has(tbody > tr:nth-child(5) > td:nth-child(7))) :is(button, [role=gridcell], td > span, td > div), [role=dialog] [role=listbox] [role=option]):not([disabled], [aria-disabled=true], [data-disabled=true], [aria-hidden=true] *, :has([disabled], [aria-disabled=true]))',
  ).filter({ hasText: /^\s*\d{1,2}\s*$/, visible: true });

// Whether a field holds what was written into it. What is filled need not be an input.
const holds = (element: ElementHandle<Element>, value: string) =>
  element.evaluate((el, value) => !(el instanceof HTMLInputElement) || el.value === value, value);

// Turns the pages of an open calendar until it shows a day that can be picked: every day of the
// month it opened on may be taken or too soon.
async function seekDays(page: Page) {
  for (let turn = 0; turn < 18 && !(await freeDays(daysShown(page))).some((day) => day.free); turn++) {
    if (!(await turnPage(page, MONTH_AFTER))) return;
  }
}

// The days that can be clicked, each with where it is in the list and, where it says, its date. One
// under another grid, such as the month drawn behind for a sliding change, cannot.
const freeDays = (days: Locator) =>
  days.evaluateAll((list) => {
    const lang = document.documentElement.lang || undefined;
    const months = [...new Set([lang, 'en', 'es'])].flatMap((locale) =>
      [...Array(12).keys()].map((month) => {
        const name = new Intl.DateTimeFormat(locale, { month: 'long' }).format(new Date(2001, month, 15));
        return [name.toLowerCase(), month + 1] as const;
      }),
    );
    // As written on the day or its cell: year first, or with the name of the month.
    const dateOf = (day: Element) => {
      for (const node of [day, day.parentElement]) {
        for (const name of ['title', 'aria-label', 'data-date', 'data-day', 'datetime', 'data-value']) {
          const text = node?.getAttribute(name)?.toLowerCase() ?? '';
          const iso = /(\d{4})-(\d\d)-(\d\d)/.exec(text)?.[0];
          if (iso) return iso;
          const year = /\b(19|20)\d\d\b/.exec(text)?.[0];
          const month = months.find(([word]) => text.includes(word))?.[1];
          if (year && month) return `${year}-${String(month).padStart(2, '0')}-${String(Number(day.textContent)).padStart(2, '0')}`;
        }
      }
      return undefined;
    };
    return list.map((day, index) => {
      // Nothing can be asked about a point outside the window.
      day.scrollIntoView({ block: 'nearest' });
      let free = true;
      // One that cannot be picked may only look it: the pointer says it may not be, or gets nothing.
      for (let node: Element | null = day; node && !node.matches('table, [role=grid]'); node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.cursor === 'not-allowed' || style.pointerEvents === 'none') free = false;
      }
      const box = day.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      const under = hit && !day.contains(hit) && hit.closest('[role=grid], table');
      if (under && under !== day.closest('[role=grid], table')) free = false;
      return { index, free, number: Number(day.textContent), date: dateOf(day) };
    });
  });

const MONTHS_AWAY = 14;
const MONTH_AFTER = /next.*month|month.*next|mes siguiente|siguiente mes|pr[oó]ximo mes/i;
const MONTH_BEFORE = /prev.*month|month.*prev|mes anterior|anterior mes/i;

const turnPage = async (page: Page, name: RegExp) => {
  const button = page.getByRole('button', { name }).filter({ visible: true }).first();
  if (!(await button.count()) || !(await button.isEnabled())) return false;
  await button.click({ timeout: 1000 }).catch(() => {});
  // The new month may slide in.
  await sleep(250);
  return true;
};

// Clicks the day of a date, written as such or year first, or another where that one cannot be.
// With "exact", no other day will do.
async function pickDay(page: Page, date: string, options: { timeout: number }, field: ElementHandle<Element>, monthFirst: boolean, exact = false) {
  const days = daysShown(page);
  // A button has a value too, an empty one: its text is what changes.
  const said = () => field.evaluate((el) => (el as HTMLInputElement).value || el.textContent).catch(() => null);
  const before = await said();
  const parts = date.split(/\D+/);
  // Written with the year last, the part over 12 is the day; where neither is, the field says which.
  const [first, second] = [Number(parts[0]), Number(parts[1])];
  const yearFirst = parts[0]!.length === 4;
  const number = yearFirst ? Number(parts[2]) : first > 12 ? first : second > 12 || monthFirst ? second : first;
  const month = yearFirst ? second : first > 12 || (second <= 12 && !monthFirst) ? second : first;
  const wanted = `${yearFirst ? parts[0] : parts[2]}-${String(month).padStart(2, '0')}-${String(number).padStart(2, '0')}`;
  let shown = await freeDays(days);
  // The months shown in full: the days of the months around them may turn the page when clicked.
  const months = () => {
    const count = new Map<string, number>();
    for (const { date } of shown) if (date) count.set(date.slice(0, 7), (count.get(date.slice(0, 7)) ?? 0) + 1);
    return [...count].filter(([, days]) => days >= 20).map(([month]) => month).sort();
  };
  // Where the days say their dates, the month is turned to until the wanted one is shown.
  // Turning takes time, so a date years away is not gone to.
  const ordinal = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));
  for (let turn = 0; turn < MONTHS_AWAY; turn++) {
    const full = months();
    if (!full.length || full.includes(wanted.slice(0, 7)) || Math.abs(ordinal(wanted) - ordinal(full[0]!)) > MONTHS_AWAY) break;
    if (!(await turnPage(page, wanted.slice(0, 7) < full[0]! ? MONTH_BEFORE : MONTH_AFTER))) break;
    shown = await freeDays(days);
  }
  const full = months();
  const inMonth = shown.filter((day) => day.free && (!full.length || !day.date || full.includes(day.date.slice(0, 7))));
  const free = inMonth.length ? inMonth : shown.filter((day) => day.free);
  let day;
  if (free.some((each) => each.date)) {
    // That date, else the first that can be after it, else the last before.
    const dated = free.filter((each) => each.date).sort((a, b) => a.date!.localeCompare(b.date!));
    day = dated.find((each) => each.date! >= wanted) ?? dated.at(-1);
  } else {
    // A month's grid may start with the end of the one before it and end with the start of the next.
    const alike = free.filter((each) => each.number === number);
    const found = alike.length ? alike : free;
    day = number > 15 ? found.at(-1) : found[0];
  }
  // Where the days say no dates, the month cannot be checked, but the number can.
  if (exact && !(day && (day.date ? day.date === wanted : day.number === number))) throw new Error(`the calendar does not let ${wanted} be picked`);
  // Where none is free the first is tried, and says what is wrong.
  await days.nth(day?.index ?? 0).click(options);
  // A day may take no click and not be marked so: nothing changes and the calendar stays. The last
  // one, the furthest to come, is then tried, and then the first.
  if (exact) return;
  for (const other of [free.at(-1), free[0]]) {
    if (other && other.index !== day?.index && (await days.count()) && (await said()) === before) await days.nth(other.index).click(options);
  }
}

// Why a choice cannot be made, with those that were seen.
export function noChoice(wanted: string, seen: string[], most = 8): string {
  const shown = [...new Set(seen)];
  const some = shown.slice(0, most).map((label) => `"${label}"`).join(', ');
  return `it has no choice "${wanted}"${some && `; it has ${some}`}${shown.length > most ? ` and ${shown.length - most} more` : ''}`;
}

// "exact" is for ways and flows that someone wrote: a day that cannot be picked is then an error, while
// exploring takes another one. "patience" is how long a list may take to offer what is asked for.
export async function act(page: Page, settle: () => Promise<boolean>, target: Seen, action: Omit<Action, 'key'>, exact = false, patience = 0) {
  const element = await elementAt(page, target.index);
  // Long enough for a busy machine; a covered element costs the whole of it.
  const options = { timeout: 3000 };
  // Filling and choosing in a native list work under a popup; a click does not.
  if (action.type === 'click') await uncover(page, settle, element);
  // What floats now, to tell what giving the value brings up.
  if (action.type !== 'click') await page.evaluate(popups, { mode: 'mark' as const, element });
  // A list made of other elements may already be open, and then what opened it need not be there.
  if (action.type === 'select' && (target.options === null || target.listbox)) {
    // A list built from other elements: open it, unless it already shows the choice, and click that.
    const seen: string[] = [];
    const offered = async () => {
      const options = (await look(page)).lists.flatMap((list) => list.options);
      seen.push(...options.map((option) => option.label));
      return options.find((option) => option.label === action.value);
    };
    let choice = await offered();
    if (!choice && !target.listbox) {
      await uncover(page, settle, element);
      await press(element, options);
      await settle();
      choice = await offered();
    }
    // Some lists only offer what matches the text typed so far.
    if (!choice && (await element.evaluate(typable))) {
      // Emptied first, so that typing what it already holds still counts as typing.
      await element.fill('', options);
      await element.fill(action.value!, options);
      await settle();
      choice = await offered();
    }
    // A list may ask for them only once the typing has stopped for a while.
    for (const deadline = Date.now() + patience; !choice && Date.now() < deadline; choice = await offered()) await sleep(100);
    if (!choice) throw new Error(noChoice(action.value!, seen));
    await (await elementAt(page, choice.index)).click(options);
  } else if (action.type === 'fill' && target.inputType === 'segments') {
    // A date given part by part is typed part by part; each part says how high it goes.
    const [year, month, day, hour = '10', minute = '30'] = action.value!.split(/\D+/);
    // Typing one part may replace the others, so each is looked up in turn.
    for (let at = 0; ; at++) {
      const segment = (await element.$$('[role=spinbutton]'))[at];
      if (!segment) break;
      const max = Number(await segment.getAttribute('aria-valuemax'));
      const part = max > 59 ? year : max === 12 ? month : max === 59 ? minute : max >= 28 ? day : hour;
      await segment.click(options);
      await page.keyboard.type(part ?? '1');
    }
  } else if (
    action.type === 'fill' &&
    // A field that shows a calendar rather than a list: a button, or a box that says it is one.
    (target.picker ||
      // Nothing can be written into a button, so a date for one is picked in what it opens.
      (DATE_WRITTEN.test(action.value!) && (await element.evaluate(takesNoText))) ||
      (target.kind === 'combobox' && /^\d{4}-\d\d-\d\d$/.test(action.value!)) ||
      (await element.evaluate((el) => el instanceof HTMLInputElement && el.readOnly)))
  ) {
    // Nothing can be typed: the day is picked in the calendar that the field opens.
    // Unless it is already open, as when looking for days left it so: a click would close it.
    const days = daysShown(page);
    if (!(await days.count())) {
      await element.click(options);
      await settle();
    }
    await seekDays(page);
    if (DATE_WRITTEN.test(action.value!) && !(await days.count())) throw new Error('it opens no calendar, so a date cannot be put in it');
    await pickDay(page, action.value!, options, element, /^mm/i.test(writtenAs(target) ?? ''), exact);
  } else if (action.type === 'fill') {
    const calendars = await daysShown(page).count();
    await element.fill(action.value!, options);
    // A date field with a mask may only hear keys: its digits are then typed, from its start.
    if (/^\d\d[/.-]\d\d[/.-]\d{4}$/.test(action.value!) && !(await holds(element, action.value!))) {
      await element.click(options);
      await page.keyboard.type(action.value!.replace(/\D/g, ''));
    }
    // Some apps only react once the field reports a finished change, or once it is left.
    await element.dispatchEvent('change');
    // A text field that opens a calendar takes a day of it, whatever its label says it is.
    // So does one that opens a calendar and does not keep what was written. It may take a moment.
    const dated = DATE_WRITTEN.test(action.value!);
    const iso = /^\d{4}-/.test(action.value!);
    if (!calendars && (!dated || !(await holds(element, action.value!))) && (await settle(), await seekDays(page), await daysShown(page).count())) {
      // The day asked for, or else a week from now, which is what most forms ask for.
      const aWeekOn = () => new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
      if (iso || !exact) await pickDay(page, iso ? action.value! : aWeekOn(), options, element, false, exact);
      else if (!(await holds(element, action.value!))) throw new Error(`it takes a day of its calendar and not "${action.value}": write the date as YYYY-MM-DD`);
    } else if (dated && !iso && (await settle(), await daysShown(page).count())) {
      // What was typed over an open calendar may be dropped on leaving: its day is clicked there too.
      const [, first, second, year] = /^(\d\d)[/.-](\d\d)[/.-](\d{4})$/.exec(action.value!)!;
      const monthFirst = /^mm/i.test(writtenAs(target) ?? '') || Number(second) > 12;
      // A calendar that is on its way out takes no click: the date stays as typed.
      await pickDay(page, monthFirst ? `${year}-${first}-${second}` : `${year}-${second}-${first}`, options, element, monthFirst).catch(() => {});
    }
    await element.evaluate((el) => (el as HTMLElement).blur());
    // A field that shows dates one way and reads them another empties itself once left: such a day
    // is given year first instead.
    const written = /^(\d\d)[/.-](\d\d)[/.-](\d{4})$/.exec(action.value!);
    if (written && (await holds(element, ''))) {
      const [, first, second, year] = written;
      const [day, month] = Number(second) > 12 ? [second, first] : [first, second];
      await element.fill(`${year}-${month}-${day}`, options);
      await element.evaluate((el) => (el as HTMLElement).blur());
    }
  } else if (action.type === 'select') await element.selectOption({ label: action.value! }, options);
  else await press(element, options);
}

// Whether an element is none that text can be written into, such as a button.
const takesNoText = (el: Element) =>
  el.matches('input[type=button], input[type=submit]') || !(el.matches('input, textarea, select, label') || (el as HTMLElement).isContentEditable);

// Clicks where a person would. A box or radio is often see-through, with what is drawn for it, or
// its label, on top of it or in its place: that is what receives the pointer. So is a list whose
// chosen value is drawn over a box that cannot be typed in.
async function press(element: ElementHandle<Element>, options: { timeout: number }) {
  const drawn = await element.evaluateHandle((el) => {
    const ticked = el instanceof HTMLInputElement && (el.type === 'checkbox' || el.type === 'radio');
    // The box of a list, or what holds one that is see-through.
    const listed = !ticked && (el.matches('input, [role=combobox]') || el.querySelector('input, [role=combobox]') !== null);
    if (!ticked && !listed) return null;
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    if (!hit || el === hit) return null;
    if (!ticked) {
      if (el.contains(hit)) return null;
      // The part of the page that holds both is the field when no other control is in it.
      let field = el.parentElement;
      while (field && !field.contains(hit)) field = field.parentElement;
      const CONTROLS = 'a, button, input, select, textarea, summary, [role=button], [role=link], [role=tab], [role=combobox], [onclick]';
      return field && field !== document.body && [...field.querySelectorAll(CONTROLS)].every((each) => el.contains(each)) ? el : null;
    }
    const labels = [...(el.labels ?? [])];
    // What is drawn for it lies on it: clicking where the box is reaches that, as a person would,
    // and not the middle of a label, which may hold a link. The drawing may be no more than a
    // pseudo-element, which cannot be clicked by itself.
    const near = el.parentElement?.contains(hit) || labels.some((label) => label.contains(hit));
    if (near && hit !== el.parentElement && !labels.includes(hit as HTMLLabelElement) && !hit.closest('a, button')) return el;
    return labels.find((label) => label.checkVisibility({ visibilityProperty: true })) ?? null;
  });
  const found = drawn.asElement();
  const target = found ?? element;
  // Forced, the pointer goes where the box is and whatever lies there gets it.
  const force = found !== null && (await found.evaluate((el, box) => el === box, element));
  try {
    await target.click(force ? { ...options, force } : options);
  } catch (error) {
    const over = await target.evaluate(coveredBy).catch(() => undefined);
    throw over ? new Error(`covered by ${over}`) : error;
  }
}

// What lies over the middle of a control and would get the click, in words; nothing when it is free.
function coveredBy(el: Element): string | undefined {
  const box = el.getBoundingClientRect();
  const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
  if (!hit || el.contains(hit) || hit.contains(el)) return undefined;
  const closest = hit.closest('a, button, [role=button], [role=link], [role=tab], dialog, [role=dialog]');
  // What holds both does not cover it.
  const control = closest?.contains(el) ? null : closest;
  const text = ((control ?? hit).getAttribute('aria-label') ?? (control ?? hit).textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const kind = !control ? 'an element' : control.matches('a, [role=link]') ? 'the link' : control.matches('dialog, [role=dialog]') ? 'the dialog' : 'the button';
  return text ? `${kind} "${text}"` : `an element without text (${hit.tagName.toLowerCase()}${hit.classList.length ? `.${hit.classList[0]}` : ''})`;
}

export interface Network {
  inflight: Set<Request>;
  last: number;
  // Requests waiting for their turn to write.
  held: number;
  // How each request that writes was answered, 0 for a blocked one.
  writes: number[];
}

// How long nothing may happen before the page counts as still, counted from the action itself:
// an app may take a few frames to react, and a module that just arrived may still be drawing.
const QUIET = 100;

// Longer than frameworks hold back what has loaded before they show it.
export const LATE_REVEAL = 400;

const DATE_WRITTEN = /^\d{4}-\d\d-\d\d|^\d\d[/.-]\d\d[/.-]\d{4}$/;

// "Must add up to 100", "deben sumar 100".
const SHARED = /(?:add(?:s)? up to|sum(?:s)? to|sumar?n?|total(?:ice|izar)?)\s+(?:exactamente\s+|exactly\s+)?(\d+)\s*(?:%|$)/;

// How much faster a page's short timers and its animations run where speed is what counts.
const HURRY = 10;
const PLAYBACK = 20;

// Runs before the app: timers of a second or less fire sooner.
function hurry(by: number) {
  const later = window.setTimeout.bind(window);
  window.setTimeout = ((handler: unknown, delay = 0, ...args: unknown[]) =>
    later(handler as TimerHandler, delay > 1000 ? delay : delay / by, ...args)) as typeof window.setTimeout;
}

// The same as waiting until the page is still, but waited for inside the page, so that it is told at
// once, and with the shorter quiet that a hurried page allows.
async function settledWithin(page: Page, network: Network): Promise<boolean> {
  let since = Date.now();
  let loaded = since;
  let stale = false;
  for (;;) {
    // Waiting for other pages is not time the app took.
    if (network.held) since = loaded = Date.now();
    const state = await page
      .evaluate(
        ({ quiet, most }) =>
          new Promise<{ still: boolean; stale: boolean }>((done) => {
            const start = performance.now();
            let clear = 0;
            const tick = () => {
              const state = (window as any).__uiatlas;
              if (!state) return done({ still: false, stale: false });
              const moving = document.getAnimations().some((animation) => {
                const end = Number(animation.effect?.getComputedTiming().endTime);
                return animation.playState === 'running' && end <= 1000;
              });
              const drawn = document.querySelector('a[href], button, input, select, textarea, [role=button], [onclick], [tabindex]') !== null;
              const still = drawn && document.readyState === 'complete' && state.timers.size === 0 && !moving && !state.stale && performance.now() - state.changed >= quiet;
              clear = still ? clear + 1 : 0;
              if (clear >= 2) done({ still: true, stale: false });
              else if (performance.now() - start > most) done({ still: false, stale: state.stale });
              else requestAnimationFrame(tick);
            };
            requestAnimationFrame(tick);
          }),
        { quiet: QUIET_WITHIN, most: 500 },
      )
      .catch(() => ({ still: false, stale: false }));
    stale = state.stale;
    if (state.still && network.inflight.size === 0 && Date.now() - network.last >= QUIET_WITHIN) return true;
    if ([...network.inflight].some((request) => ['document', 'script'].includes(request.resourceType()))) loaded = Date.now();
    if (Date.now() - since > 15_000 || Date.now() - loaded > 2500) return !stale;
    if (state.still) await sleep(10);
  }
}

const QUIET_WITHIN = 25;

// Waits until no request, short timer or change to the page is left, but never for long, except
// for code that is still loading. False when the address changed and nothing was drawn since.
async function settled(page: Page, network: Network): Promise<boolean> {
  let since = Date.now();
  // When the page last had code on the way; what it does with that code gets its own time.
  let loaded = since;
  let stale = false;
  for (;;) {
    // Waiting for other pages is not time the app took.
    if (network.held) since = loaded = Date.now();
    const state = await page
      .evaluate((quiet) => {
        const state = (window as any).__uiatlas;
        if (!state) return { still: false, stale: false };
        // Short animations end on their own and change what can be seen and clicked without a change to
        // the page.
        const moving = document.getAnimations().some((animation) => {
          const end = Number(animation.effect?.getComputedTiming().endTime);
          return animation.playState === 'running' && end <= 1000;
        });
        // A page with nothing to use has most likely not drawn itself yet.
        const drawn = document.querySelector('a[href], button, input, select, textarea, [role=button], [onclick], [tabindex]') !== null;
        const loaded = drawn && document.readyState === 'complete' && state.timers.size === 0 && !moving;
        return { still: loaded && !state.stale && performance.now() - state.changed >= quiet, stale: state.stale as boolean };
      }, QUIET)
      // The page is between two documents.
      .catch(() => ({ still: false, stale: false }));
    stale = state.stale;
    if (state.still && network.inflight.size === 0 && Date.now() - Math.max(since, network.last) >= QUIET) return true;
    const loading = [...network.inflight].some((request) => ['document', 'script'].includes(request.resourceType()));
    if (loading) loaded = Date.now();
    if (Date.now() - since > 15_000 || Date.now() - loaded > 4000) return !stale;
    await sleep(20);
  }
}

// What is left of the name of a layer without the texts of the record it was opened from.
function withoutRecord(layer: string, texts: string[]): string {
  const without = texts.filter((text) => text.length >= 3).sort((a, b) => b.length - a.length).reduce((name, text) => name.replaceAll(text, ''), layer);
  if (without === layer) return layer;
  return without.replace(/\s+/g, ' ').replace(/(\s+(for|of|to|as|a|al|de|del|en|para))?[\s\p{P}]*$/iu, '').trim() || 'menu';
}

// What stands for the path and the dialogs of a record that another one already showed.
interface Alias {
  paths: Map<string, string>;
  layers: Map<string, string>;
}

const keyed = (
  seen: Snapshot,
  openers: Map<string, string>,
  columns: Map<string, string>,
  shape: (path: string) => string,
  alias?: Alias,
  facts?: (path: string) => ReturnType<Records['of']>,
): Snapshot => {
  const layers = alias?.layers;
  const snapshot: Snapshot = {
    ...seen,
    path: alias?.paths.get(seen.path) ?? seen.path,
    address: seen.address ?? seen.path,
    controls: seen.controls.map((control) => (control.layer !== null && layers?.has(control.layer) ? { ...control, layer: layers.get(control.layer)! } : control)),
  };
  const record = facts?.(seen.path);
  return {
  ...snapshot,
  controls: snapshot.controls.map((control) => {
    const own = record && control.kind === 'link' && control.layer === null ? ownName(record, control.name) : undefined;
    const column = `${shape(snapshot.path)}|${control.group}`;
    // The first one stays: under another tab, the same place may hold another button.
    if (control.usual !== null && !columns.has(column)) columns.set(column, control.usual);
    const usual = columns.get(column);
    const seen = usual === undefined ? control : { ...control, worded: control.wording !== usual };
    return { ...seen, key: keyOf(snapshot.path, seen, control.layer === null ? undefined : openers.get(control.layer), shape, own) };
  }),
  };
};

export async function look(page: Page, hidden = false, record?: string, shape = screenPath): Promise<Snapshot> {
  const seen = await page.evaluate(collect, { ...TABLES, hidden, ...(record === undefined ? {} : { record: holding(record) }) });
  const path = routeOf(page.url());
  const controls = seen.controls.map((control) => ({ ...control, key: keyOf(path, control, undefined, shape) }));
  return { path, title: seen.title, tab: seen.tab, messages: seen.messages, brief: seen.brief, lists: seen.lists, records: seen.records, controls };
}
