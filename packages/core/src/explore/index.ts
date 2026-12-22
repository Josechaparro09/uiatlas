// Explores a running app in a browser, once per role, and reports the controls it saw.
import { chromium, type Browser } from 'playwright';
import { UserError, type Project } from '../config.ts';
import type { Control, Step } from '../schema.ts';
import { crawl, type Crawl, type Lock, type Path, type Sighting } from './crawl.ts';
import { commonStart, slug, unique } from './identity.ts';
import { allowedOrigins, BlockedLog, type Blocked } from './safety.ts';
import type { Role } from './session.ts';

export interface ExploredScreen {
  id: string;
  path: string;
  title: string;
}

export interface ExploredControl {
  id: string;
  screen: string;
  // The dialog or menu the control sits in.
  layer: string | null;
  kind: Control['kind'];
  name: string | null;
  // Every name it was seen with; more than one when it is repeated or changes.
  samples: string[];
  roles: string[];
  disabled: boolean;
  reach?: Step[];
  locator?: string;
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
}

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

export async function explore(project: Project, shared: { browser?: Browser } = {}): Promise<ExploreResult> {
  const origin = new URL(project.baseUrl).origin;
  if (!allowedOrigins(project).has(origin)) {
    throw new UserError(`Refusing to explore: the origin of "baseUrl" (${origin}) is not in "allow". Add it to "allow" in config.json.`);
  }
  const browser = shared.browser ?? (await launchBrowser(project.browser, project.allow));
  const blocked = new BlockedLog();
  // Roles share the app's data, so while it can change only one of them may use it at a time.
  const stateful = project.writes === 'allow';
  const lock = stateful && project.reset ? mutex() : <T>(work: () => Promise<T>) => work();
  const options = { deadline: Date.now() + project.limits.seconds * 1000, concurrency: stateful ? 1 : 2, lock };
  const roles: Role[] = Object.entries(project.roles).map(([name, role]) => ({ name, query: role.query ?? {}, storageState: role.storageState }));
  try {
    const crawls = await Promise.all(
      roles.map(async (role) => ({ role: role.name, result: await crawl({ project, browser, role, blocked, cache: new Map() }, options) })),
    );
    if (crawls.every(({ result }) => result.screens.size === 0)) {
      const why = crawls.flatMap(({ result }) => result.failures)[0]?.error ?? 'no route was visited';
      throw new UserError(`No page of ${project.baseUrl} could be opened (${why}). Start the app, or check "baseUrl" and "roles".`);
    }
    return { version: '1', baseUrl: project.baseUrl, ...merge(crawls), blocked: blocked.list() };
  } finally {
    if (!shared.browser) await browser.close();
  }
}

function mutex(): Lock {
  let last: Promise<unknown> = Promise.resolve();
  return (work) => {
    const next = last.then(work, work);
    last = next.catch(() => {});
    return next;
  };
}

interface Merged {
  first: Sighting;
  names: Set<string>;
  enabled: boolean;
  roles: string[];
  paths: Path[];
  id: string;
}

function merge(crawls: { role: string; result: Crawl }[]) {
  const screens = new Map<string, ExploredScreen>();
  const controls = new Map<string, Merged>();
  const screenIds = new Set<string>();
  for (const { role, result } of crawls) {
    for (const [path, title] of result.screens) {
      if (screens.has(path)) continue;
      const id = unique(path.split('/').map(slug).filter(Boolean).join('-') || 'home', screenIds);
      screens.set(path, { id, path, title });
    }
    for (const sighting of result.sightings.values()) {
      const merged = controls.get(sighting.key) ?? { first: sighting, names: new Set<string>(), enabled: false, roles: [], paths: [], id: '' };
      for (const name of sighting.names) merged.names.add(name);
      merged.enabled ||= sighting.enabled;
      merged.roles.push(role);
      merged.paths.push(sighting.reach);
      controls.set(sighting.key, merged);
    }
  }

  const ids = new Set<string>();
  const unnamed = new Map<string, number>();
  for (const merged of controls.values()) {
    const { control, screen } = merged.first;
    const prefix = [screens.get(screen)!.id, control.layer ? slug(control.layer) || 'dialog' : null].filter(Boolean).join('.');
    let base = slug(commonStart([...merged.names]));
    if (!base) {
      const number = (unnamed.get(prefix) ?? 0) + 1;
      unnamed.set(prefix, number);
      base = `unnamed-${number}`;
    }
    merged.id = unique(`${prefix}.${base}`, ids);
  }

  const toStep = (action: Path['steps'][number]): Step => {
    const id = controls.get(action.key)!.id;
    if (action.type === 'fill') return { fill: id, example: action.value! };
    if (action.type === 'select') return { select: id, option: action.value! };
    return { click: id };
  };
  const describe = (path: Path) => [`goto ${path.route}`, ...path.steps.map((s) => `${s.type} ${controls.get(s.key)?.id ?? '?'}`)].join(', ');

  const list = [...controls.values()].map(({ first, names, enabled, roles, paths, id }): ExploredControl => {
    const { control, screen } = first;
    const samples = [...names];
    // A step may only use controls that every role of this control can use.
    const usable = paths
      .filter((path) => path.steps.every((s) => roles.every((role) => controls.get(s.key)!.roles.includes(role))))
      .sort((a, b) => a.steps.length - b.steps.length)[0];
    return {
      id,
      screen: screens.get(screen)!.id,
      layer: control.layer,
      kind: control.kind,
      name: samples.length === 1 ? samples[0]! : null,
      samples,
      roles,
      disabled: !enabled,
      ...(usable ? { reach: [{ goto: usable.route }, ...usable.steps.map(toStep)] } : {}),
      ...(samples.length !== 1 ? { locator: control.locator } : {}),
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
    failures: [...new Set(crawls.flatMap(({ result }) => result.failures.map((f) => `${describe(f.path)}: ${f.error}`)))],
  };
}
