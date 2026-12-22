// Breadth-first exploration for one role: every new control is tried once, by the shortest path to it.
import { UserError } from '../config.ts';
import { keyOf, screenPath } from './identity.ts';
import type { Seen } from './in-page.ts';
import { replay, type Action, type Replay, type Snapshot } from './session.ts';
import { isSearch, NO_MATCH, valueFor } from './values.ts';

export interface Path {
  route: string;
  steps: Action[];
}

export interface Sighting {
  key: string;
  control: Seen;
  screen: string;
  names: Set<string>;
  enabled: boolean;
  reach: Path;
}

export interface Crawl {
  sightings: Map<string, Sighting>;
  // Screen path -> title.
  screens: Map<string, string>;
  actions: number;
  limit: 'actions' | 'depth' | 'seconds' | null;
  queued: Path[];
  failures: { path: Path; error: string }[];
}

const MAX_OPTIONS = 8;

export type Lock = <T>(work: () => Promise<T>) => Promise<T>;

export async function crawl(run: Replay, options: { deadline: number; concurrency: number; lock: Lock }): Promise<Crawl> {
  const { limits, routes, baseUrl } = run.project;
  const result: Crawl = { sightings: new Map(), screens: new Map(), actions: 0, limit: null, queued: [], failures: [] };
  const visited = new Set<string>();
  const queue: Path[] = [];
  let deepest: Path[] = [];

  const visit = (route: string) => {
    if (visited.has(route)) return;
    visited.add(route);
    queue.push({ route, steps: [] });
  };
  routes.forEach(visit);

  function register(path: Path, snapshot: Snapshot) {
    const screen = screenPath(snapshot.path);
    if (!result.screens.has(screen)) result.screens.set(screen, snapshot.title || screen);

    const messages = snapshot.messages.map((name): Seen => ({
      index: -1,
      kind: 'other',
      name,
      disabled: false,
      message: true,
      layer: null,
      group: null,
      form: null,
      inputType: null,
      options: null,
      href: null,
      locator: '[role=status]',
    }));
    const transient = messages.map((message) => ({ ...message, key: keyOf(snapshot.path, message) }));

    const added: (Seen & { key: string })[] = [];
    for (const control of [...snapshot.controls, ...transient]) {
      let sighting = result.sightings.get(control.key);
      if (!sighting) {
        sighting = { key: control.key, control, screen, names: new Set(), enabled: false, reach: path };
        result.sightings.set(control.key, sighting);
        added.push(control);
      } else if (!control.disabled && !sighting.enabled) added.push(control);
      if (control.name) sighting.names.add(control.name);
      sighting.enabled ||= !control.disabled;
    }
    for (const control of added) plan(path, snapshot, control);
  }

  function plan(path: Path, snapshot: Snapshot, control: Seen & { key: string }) {
    if (control.message) return;
    const step = (type: Action['type'], value?: string, key = control.key): Action => (value === undefined ? { type, key } : { type, key, value });
    const then = (...steps: Action[]) => {
      const next = { route: path.route, steps: [...path.steps, ...steps] };
      (next.steps.length > limits.depth ? deepest : queue).push(next);
    };

    const fields = snapshot.controls.filter(
      (field) =>
        control.form !== null && field.form === control.form && !field.disabled && (field.kind === 'textbox' || field.kind === 'date'),
    );
    const fillForm = () => fields.map((field) => step('fill', valueFor(field), field.key));
    if (control.disabled) {
      // A button may stay disabled until its form is filled.
      if (control.kind === 'button' && fields.length) then(...fillForm(), step('click'));
      return;
    }

    if (control.href) {
      const target = new URL(control.href);
      if (target.origin !== new URL(baseUrl).origin) return;
      visit(target.pathname);
    }
    if (control.options) {
      const choices = control.options.filter((option) => !option.selected);
      if (control.options.length <= MAX_OPTIONS) for (const option of choices) then(step('select', option.label));
    } else if (control.kind === 'textbox' || control.kind === 'date') {
      // Fields of a form are filled together with the button that sends it.
      if (isSearch(control)) then(step('fill', valueFor(control))), then(step('fill', NO_MATCH));
      else if (!control.form) then(step('fill', valueFor(control)));
    } else {
      then(step('click'));
      if (control.kind === 'button' && fields.length) then(...fillForm(), step('click'));
    }
  }

  async function attempt(path: Path): Promise<{ path: Path; snapshot?: Snapshot; error?: string }> {
    try {
      return { path, snapshot: await options.lock(() => replay(run, path.route, path.steps)) };
    } catch (error) {
      if (error instanceof UserError) throw error;
      return { path, error: (error as Error).message.split('\n')[0]! };
    }
  }

  while (queue.length) {
    const out = Date.now() > options.deadline ? 'seconds' : result.actions >= limits.actions ? 'actions' : null;
    if (out) {
      result.limit = out;
      break;
    }
    // Visiting a route is not an action; everything else counts.
    const batch: Path[] = [];
    let counted = 0;
    while (queue.length && batch.length < options.concurrency) {
      if (queue[0]!.steps.length) {
        if (result.actions + counted >= limits.actions) break;
        counted++;
      }
      batch.push(queue.shift()!);
    }
    result.actions += counted;
    for (const { path, snapshot, error } of await Promise.all(batch.map(attempt))) {
      if (snapshot) register(path, snapshot);
      else result.failures.push({ path, error: error! });
    }
  }
  if (!result.limit && deepest.length) result.limit = 'depth';
  result.queued = [...queue, ...deepest];
  return result;
}
