// Explores a running app in a browser, once per role, and reports the controls it saw.
import { forcingFor, type ForcedReport } from './forcing.ts';
import { routePatterns } from '../scan/routes.ts';
import { shaper } from './paths.ts';
import { availableParallelism } from 'node:os';
import { chromium, type Browser } from 'playwright';
import { UserError, type Project } from '../config.ts';
import type { Control, Step } from '../schema.ts';
import { crawl, type Crawl, type Path, type Sighting } from './crawl.ts';
import { Exchange } from './exchange.ts';
import { dataGate, openData } from './gate.ts';
import { KEPT, livePages, unstack, verify, type Explored, type Verified } from './live.ts';
import { literalsOf } from './literals.ts';
import { Records } from './records.ts';
import { commonStart, guideOf, isLayout, isRecordLink, openerOf, slug, unique } from './identity.ts';
import { allowedOrigins, BlockedLog, type Blocked } from './safety.ts';
import { reset, type Replay, type Role } from './session.ts';

export interface ExploredScreen {
  // For a path with ":id", the address of one record.
  example?: string;
  id: string;
  path: string;
  title: string;
}

export interface ExploredControl {
  id: string;
  screen: string;
  // The other screens that show the same control.
  alsoOn?: string[];
  // The dialog or menu the control sits in.
  layer: string | null;
  kind: Control['kind'];
  name: string | null;
  // Every name it was seen with; more than one when it is repeated or changes.
  samples: string[];
  aliases?: string[];
  roles: string[];
  disabled: boolean;
  reach?: Step[];
  locator?: string;
  // The id is the data-guide value the app gives the element.
  guide?: boolean;
  // A status message, which is shown rather than used.
  message?: boolean;
}

export interface ExploreResult {
  version: '1';
  baseUrl: string;
  screens: ExploredScreen[];
  controls: ExploredControl[];
  blocked: Blocked[];
  actions: number;
  limit: { hit: 'actions' | 'depth' | 'seconds' | null; queued: string[] };
  failures: string[];
  warnings?: string[];
  // Forms that took none of the values tried on them.
  rejected?: { screen: string; button: string; error: string; checks?: string }[];
  forced?: ForcedReport;
  // With the "live" engine: how the recorded ways stand.
  paths?: Verified;
}

// Without a reset, a run that may write changes the data it is exploring.
export const resetWarning = ({ writes, reset }: Project) =>
  writes === 'allow' && !reset
    ? '"writes" is "allow" and there is no "reset": the run changes the data it explores, which makes actions fail. Add "reset" to config.json.'
    : undefined;

// With `allow`, the browser cannot even look up other hosts, which covers the requests it makes
// on its own and that interception does not see.
export async function launchBrowser(choice?: Project['browser'], allow: string[] = []): Promise<Browser> {
  const hosts = new Set(allow.map((value) => new URL(value).hostname.replace(/^\[|\]$/g, '')));
  const rules = ['MAP * ~NOTFOUND', ...[...hosts].map((host) => `EXCLUDE ${host}`)].join(', ');
  const args = hosts.size ? [`--host-resolver-rules=${rules}`] : [];
  const channels = choice ? [choice] : (['chrome', 'msedge', 'chromium'] as const);
  for (const channel of channels) {
    try {
      return await chromium.launch(channel === 'chromium' ? { args } : { args, channel });
    } catch {
      // Try the next one.
    }
  }
  throw new UserError(`No browser could be started (tried ${channels.join(', ')}). Install Chrome or Edge, or set "browser" in config.json.`);
}

export interface ExploreOptions {
  browser?: Browser;
  // Said now and then while the run lasts.
  progress?: { every: number; tell: (line: string) => void };
  // Pages each role keeps with the "live" engine.
  kept?: number;
}

export async function explore(project: Project, shared: ExploreOptions = {}): Promise<ExploreResult> {
  const origin = new URL(project.baseUrl).origin;
  if (!allowedOrigins(project).has(origin)) {
    throw new UserError(`Refusing to explore: the origin of "baseUrl" (${origin}) is not in "allow". Add it to "allow" in config.json.`);
  }
  const browser = shared.browser ?? (await launchBrowser(project.browser, project.allow));
  const blocked = new BlockedLog();
  const pages = Math.min(PAGES, Math.max(2, Math.floor(availableParallelism() / 2)));
  const restore = project.reset ? () => reset(project) : undefined;
  const routes = await routePatterns(project.dir, project.source).catch(() => []);
  const live = project.engine === 'live';
  const perRole = shared.kept ?? KEPT;
  const data = openData(restore);
  const began = Date.now();
  const options = {
    paths: shaper(routes, project.routes),
    deadline: Date.now() + project.limits.seconds * 1000,
    // A replay that writes runs alone: the gate sees to that.
    concurrency: live ? perRole : PAGES,
    gate: live ? data.gate : dataGate(pages, restore),
    hasVisitor: Object.values(project.roles).some((role) => !role.storageState),
  };
  const roles: Role[] = Object.entries(project.roles).map(([name, role]) => ({ name, query: role.query ?? {}, storageState: role.storageState }));
  const records = new Records();
  const literals = await literalsOf(project).catch(() => new Set<string>());
  const exchange = roles.length > 1 ? new Exchange(roles.length) : undefined;
  const started = Date.now();
  // How far each role has got.
  const counts: (() => { actions: number; queued: number })[] = [];
  const telling =
    shared.progress &&
    setInterval(() => {
      const now = counts.map((read) => read());
      const total = (of: 'actions' | 'queued') => now.reduce((sum, item) => sum + item[of], 0);
      const seconds = Math.round((Date.now() - started) / 1000);
      shared.progress!.tell(`exploring: ${seconds}s, ${total('actions')} actions done, ${total('queued')} left to try`);
    }, shared.progress.every);
  const forcing = await forcingFor(project);
  let verified: Verified | undefined;
  const walked: Explored[] = [];
  try {
    const crawls = await Promise.all(
      roles.map(async (role) => {
        const run = { project, browser, role, blocked, records, cache: new Map(), shape: (path: string) => options.paths.shape(path) };
        const probe = forcing && ((found: Crawl) => forcing.probe(run, role.name, found));
        const kept = live ? livePages(run, data.clean, perRole) : undefined;
        try {
          const result = await crawl(run, { ...options, literals, ...(exchange ? { exchange } : {}), track: (read) => counts.push(read), ...(probe ? { probe } : {}), ...(kept ? { live: kept } : {}) });
          if (kept) walked.push({ run, found: result, proven: kept.proven });
          return { role: role.name, result };
        } finally {
          await kept?.close();
        }
      }),
    );
    if (crawls.every(({ result }) => result.screens.size === 0)) {
      const why = crawls.flatMap(({ result }) => result.failures)[0]?.error ?? 'no route was visited';
      throw new UserError(`No page of ${project.baseUrl} could be opened (${why}). Start the app, or check "baseUrl" and "roles".`);
    }
    // Once every role has been explored, so that no exploring writes beside the walking.
    if (live) {
      await data.clean();
      shared.progress?.tell(`explored in ${((Date.now() - began) / 1000).toFixed(0)}s`);
      for (const { found } of walked) unstack(found);
      const walking = Date.now();
      verified = await verify(walked, data.gate, dataGate(pages, restore), pages);
      shared.progress?.tell(`walked the recorded ways again in ${((Date.now() - walking) / 1000).toFixed(0)}s`);
    }
    const merged = merge(crawls, roles.some((role) => role.storageState));
    const warning = resetWarning(project);
    if (warning) merged.warnings.unshift(warning);
    const forced = forcing?.report(crawls, merged, options.paths.shape);
    return { version: '1', baseUrl: project.baseUrl, ...merged, ...(forced ? { forced } : {}), ...(verified ? { paths: verified } : {}), blocked: blocked.list() };
  } finally {
    clearInterval(telling);
    if (!shared.browser) await browser.close();
  }
}

// Pages open at once, across all roles.
const PAGES = 4;

interface Merged {
  first: Sighting;
  names: Set<string>;
  aliases: Set<string>;
  enabled: boolean;
  roles: string[];
  paths: Path[];
  id: string;
  screens: Set<string>;
}

// A form that some role or some choice got through was not out of reach.
// Signing in with invented values is expected to fail when the app has roles that are signed in already.
function rejectedForms(crawls: { result: Crawl }[], signedIn: boolean) {
  const accepted = new Set(crawls.flatMap(({ result }) => [...result.accepted]));
  // Where nothing was said, the same button having got through while asking some of the same things
  // is the same step in another state, such as with its list filtered away. A later step of a wizard
  // asks other things, and is reported even so.
  type Form = [key: string, route: string, asked: string[]];
  const through = [...accepted].map((form) => JSON.parse(form) as Form);
  const gotThrough = (form: string) => {
    const [key, route, asked] = JSON.parse(form) as Form;
    return through.some(([k, r, other]) => k === key && r === route && other.some((field) => asked.includes(field)));
  };
  const left = crawls
    .flatMap(({ result }) => [...result.rejected])
    .filter(([form, item]) => !accepted.has(form) && !(item.error === 'nothing happened' && gotThrough(form)) && !(signedIn && item.signIn));
  const rejected = [...new Map(left.map(([, item]) => [JSON.stringify(item), item])).values()];
  return rejected.length ? { rejected } : {};
}

// The button that says who is signed in is named differently for each of them: in one place of the
// layout, a button that each role sees under a name of its own is one control. So is what it opens.
function accountAliases(crawls: { result: Crawl }[]) {
  const places = new Map<string, Map<string, Set<number>>>();
  for (const [role, { result }] of crawls.entries()) {
    for (const { key, control } of result.sightings.values()) {
      if (control.area === null || control.kind !== 'button') continue;
      const place = JSON.stringify([control.area, control.locator]);
      const keys = places.get(place) ?? new Map<string, Set<number>>();
      places.set(place, keys.set(key, (keys.get(key) ?? new Set()).add(role)));
    }
  }
  const same: [string, string][] = [];
  for (const keys of places.values()) {
    const roles = [...keys.values()].flatMap((set) => [...set]);
    // Each role under one name, and no name for two of them.
    if (keys.size < 2 || new Set(roles).size !== roles.length || [...keys.values()].some((set) => set.size > 1)) continue;
    const [first, ...others] = keys.keys();
    for (const other of others) same.push([other, first!]);
  }
  return (key: string) =>
    same.reduce((now, [other, first]) => (now === other ? first : now.startsWith('["layout","layer"') ? now.replace(JSON.stringify(other), () => JSON.stringify(first)) : now), key);
}

function merge(crawls: { role: string; result: Crawl }[], signedIn: boolean) {
  const screens = new Map<string, ExploredScreen>();
  const controls = new Map<string, Merged>();
  const screenIds = new Set<string>();
  const alias = accountAliases(crawls);
  const redirected = new Map(crawls.map(({ role, result }) => [role, result.redirected]));
  for (const { role, result } of crawls) {
    for (const [path, title] of result.screens) {
      if (screens.has(path)) continue;
      const named = path.split('/').map((segment) => (segment === ':id' ? 'detail' : slug(segment)));
      const id = unique(named.filter(Boolean).join('-') || 'home', screenIds);
      const example = result.examples.get(path);
      screens.set(path, { id, path, title, ...(example ? { example } : {}) });
    }
    for (const sighting of result.sightings.values()) {
      const key = alias(sighting.key);
      const merged = controls.get(key) ?? { first: sighting, names: new Set<string>(), aliases: new Set<string>(), enabled: false, roles: [], paths: [], id: '', screens: new Set<string>() };
      for (const name of sighting.names) merged.names.add(name);
      for (const alias of sighting.aliases) merged.aliases.add(alias);
      merged.enabled ||= sighting.enabled;
      merged.roles.push(role);
      if (!sighting.unheld) merged.paths.push(sighting.reach);
      for (const screen of sighting.screens) merged.screens.add(screen);
      controls.set(key, merged);
    }
  }

  // What a layout control opens is on every screen that has the control, though it was opened once.
  // Openers come first here, since a control is seen before what it opens.
  for (const [key, merged] of controls) {
    const opener = openerOf(key);
    for (const screen of (opener && controls.get(opener)?.screens) || []) merged.screens.add(screen);
  }

  // Ids the app gives are taken first, so that no invented one gets in their way.
  const ids = new Set<string>();
  for (const merged of controls.values()) {
    const guide = guideOf(merged.first.control);
    if (guide) merged.id = unique(guide, ids);
  }
  const unnamed = new Map<string, number>();
  for (const merged of controls.values()) {
    if (merged.id) continue;
    const { control, screen } = merged.first;
    // What several screens show belongs to the layout; an account menu is named after nobody.
    const shared = isLayout(merged.first.key) && merged.screens.size > 1;
    const account = merged.first.key.includes('\\"account\\"');
    const layer = control.layer ? (account ? 'menu' : slug(control.layer) || 'dialog') : null;
    const prefix = [shared ? 'layout' : screens.get(screen)!.id, layer].filter(Boolean).join('.');
    // A control of a card is named by what the card does not say about it.
    const said = /^(card|row)\|/.test(control.group ?? '') && control.wording.includes('*') ? control.wording.replace(/[*#]/g, ' ') : undefined;
    // A link that says what the record is is not named after one record.
    let base = isRecordLink(merged.first.key) ? 'record' : slug(said ?? commonStart([...merged.names]));
    if (!base) {
      const number = (unnamed.get(prefix) ?? 0) + 1;
      unnamed.set(prefix, number);
      base = `unnamed-${number}`;
    }
    merged.id = unique(`${prefix}.${base}`, ids);
  }

  const toStep = (action: Path['steps'][number]): Step => {
    const id = controls.get(alias(action.key))!.id;
    const row = action.row === undefined ? {} : { row: action.row };
    if (action.type === 'fill') return { fill: id, example: action.value!, ...row };
    if (action.type === 'select') return { select: id, option: action.value!, ...row };
    return { click: id, ...row };
  };
  const describe = (path: Path) => [`goto ${path.route}`, ...path.steps.map((s) => `${s.type} ${controls.get(alias(s.key))?.id ?? '?'}`)].join(', ');

  const list = [...controls.values()].map(({ first, names, aliases, enabled, roles, paths, id, screens: shownOn }): ExploredControl => {
    const { control, screen } = first;
    const samples = [...names];
    // A step may only use controls that every role of this control can use.
    const usable = paths
      .filter((path) => path.steps.every((s) => roles.every((role) => controls.get(alias(s.key))!.roles.includes(role))))
      .filter((path) => roles.every((role) => !redirected.get(role)!.has(path.route)))
      .sort((a, b) => a.steps.length - b.steps.length)[0];
    return {
      id,
      screen: screens.get(screen)!.id,
      ...(shownOn.size > 1 ? { alsoOn: [...shownOn].filter((path) => path !== screen).map((path) => screens.get(path)!.id) } : {}),
      layer: control.layer,
      kind: control.kind,
      name: samples.length === 1 && !isRecordLink(first.key) ? samples[0]! : null,
      samples: [...new Set([...samples, ...aliases])],
      ...(aliases.size ? { aliases: [...aliases] } : {}),
      roles,
      disabled: !enabled,
      ...(usable ? { reach: [{ goto: usable.route }, ...usable.steps.map(toStep)] } : {}),
      ...(samples.length !== 1 || isRecordLink(first.key) ? { locator: control.locator } : {}),
      ...(guideOf(control) ? { guide: true } : {}),
      ...(control.message ? { message: true } : {}),
    };
  });

  const limits = crawls.flatMap(({ result }) => result.limit ?? []);
  return {
    screens: [...screens.values()],
    controls: list,
    actions: crawls.reduce((sum, { result }) => sum + result.actions, 0),
    limit: {
      hit: (['seconds', 'actions', 'depth'] as const).find((name) => limits.includes(name)) ?? null,
      queued: [...new Set(crawls.flatMap(({ result }) => result.queued.map(describe)))],
    },
    warnings: [...new Set(crawls.flatMap(({ result }) => [...result.warnings]))],
    ...rejectedForms(crawls, signedIn),
    failures: [...new Set(crawls.flatMap(({ result }) => result.failures.map((f) => `${describe(f.path)}: ${f.error}`)))],
  };
}
