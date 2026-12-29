// Where forcing states can help, what it leads to, and what is left that no real path reaches.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Project } from '../config.ts';
import { normalise } from '../kinds.ts';
import type { ScanResult } from '../scan/index.ts';
import type { Crawl, Path } from './crawl.ts';
import { force, readSource, type Forced, type ForceTarget, type Forcing } from './force.ts';
import { isLayout, slug, unique } from './identity.ts';
import type { Replay } from './session.ts';

export interface ForcedControl {
  id: string;
  screen: string;
  kind: string;
  name: string;
  layer: string | null;
  roles: string[];
  state: string;
}

export interface ForcedReport {
  // Why nothing was forced.
  skipped?: string;
  tries: number;
  blockedWrites: number;
  seconds: number;
  // Seen when forced, and then on a real path too.
  recovered: number;
  // Seen only when forced: they exist, but no way to them was found.
  controls: ForcedControl[];
}

// Other tries at each form of a screen on which something showed only when forced.
const VARIANTS = 3;

// The screens where something in the code was not reached, or a form was not completed.
function targetsOf(found: Crawl, scanned: ScanResult | undefined): ForceTarget[] {
  const screens = new Set([...found.rejectedAt.values()].map((item) => item.screen));
  if (scanned) {
    const names = new Set([...found.sightings.values()].flatMap((sighting) => [...sighting.names].map(normalise)));
    const written = scanned.controls.filter((control) => control.reachable && control.name !== null);
    const missing = new Set(written.filter((control) => !names.has(normalise(control.name!))).map((control) => control.file));
    for (const screen of found.screens.keys()) {
      const shown = [...found.sightings.values()].filter((sighting) => sighting.screen === screen && !isLayout(sighting.key));
      const own = new Set(shown.flatMap((sighting) => [...sighting.names].map(normalise)));
      const files = new Set(written.filter((control) => own.has(normalise(control.name!))).map((control) => control.file));
      // What a part of the screen brings in is part of the screen.
      for (const file of files) for (const part of scanned.imports?.[file] ?? []) files.add(part);
      if ([...files].some((file) => missing.has(file))) screens.add(screen);
    }
  }
  const targets: ForceTarget[] = [...screens].map((screen) => ({ route: found.examples.get(screen) ?? screen, steps: [] }));
  // Forms that are not there when the screen opens: those of its dialogs, and those that took nothing.
  const layers = new Set<string>();
  for (const sighting of found.sightings.values()) {
    const { layer, form } = sighting.control;
    const name = JSON.stringify([sighting.screen, layer]);
    if (!screens.has(sighting.screen) || layer === null || form === null || layers.has(name)) continue;
    layers.add(name);
    targets.push({ route: sighting.reach.route, steps: sighting.reach.steps });
  }
  for (const { path } of found.rejectedAt.values()) targets.push({ route: path.route, steps: path.steps });
  return [...new Map(targets.map((target) => [JSON.stringify(target), target])).values()];
}

// The id the map gives the screen of an address: that of its kind of record, where it has one.
export const screenNamed = (screens: { id: string; path: string }[], shape: (path: string) => string) => (path: string) => {
  const route = shape(path);
  return (screens.find((screen) => screen.path === path) ?? screens.find((screen) => screen.path === route))?.id ?? (slug(route) || 'home');
};

export async function forcingFor(project: Project) {
  const { forceTries, forceSeconds } = project.limits;
  if (!forceTries) return undefined;
  const scanned = await readFile(join(project.dir, 'scan.json'), 'utf8').then((text) => JSON.parse(text) as ScanResult, () => undefined);
  const source = await readSource(project).catch(() => ({ strings: new Map<string, Set<string>>(), components: new Set<string>() }));
  const done: { role: string; forcing: Forcing; seconds: number }[] = [];

  return {
    async probe(run: Replay, role: string, found: Crawl): Promise<Path[]> {
      const targets = targetsOf(found, scanned);
      if (!targets.length) return [];
      const started = Date.now();
      const forcing = await force(run, targets, { known: new Set(found.sightings.keys()), source, tries: forceTries, deadline: started + forceSeconds * 1000 });
      done.push({ role, forcing, seconds: (Date.now() - started) / 1000 });
      // Back to the forms that may lead there, with other values.
      const after = Map.groupBy([...forcing.found.values()], (forced) => forced.target);
      return [...after].flatMap(([target, list]) => {
        const seeks = list.map((forced) => forced.key);
        return (forcing.forms.get(target) ?? []).flatMap((key) =>
          Array.from({ length: VARIANTS }, (_, at): Path => ({
            route: target.route,
            steps: [...target.steps, { type: 'complete', key }],
            depth: target.steps.length + 1,
            variant: at + 1,
            seeks,
          })),
        );
      });
    },

    report(crawls: { role: string; result: Crawl }[], merged: { screens: { id: string; path: string }[]; controls: { id: string }[] }, shape: (path: string) => string): ForcedReport | undefined {
      if (!done.length) return undefined;
      const seen = new Set(crawls.flatMap(({ result }) => [...result.sightings.keys()]));
      const byRole = new Map(crawls.map(({ role, result }) => [role, result.sightings]));
      const ids = new Set(merged.controls.map((control) => control.id));
      const left = new Map<string, Forced & { roles: string[] }>();
      const recovered = new Set<string>();
      // The same control on the same screen, or in the layout, has a way, whatever its menu is named after.
      const sighted = crawls.flatMap(({ result }) => [...result.sightings.values()]);
      const reached = ({ control, path }: Forced) =>
        sighted.some(
          (other) =>
            other.control.kind === control.kind &&
            other.control.name === control.name &&
            (isLayout(other.key) || other.screen === path || other.screen === shape(path)),
        );
      for (const { role, forcing } of done) {
        for (const [key, forced] of forcing.found) {
          if (byRole.get(role)!.has(key)) recovered.add(key);
          else if (seen.has(key) || reached(forced)) continue;
          else left.set(key, { ...(left.get(key) ?? { ...forced, roles: [] }), roles: [...(left.get(key)?.roles ?? []), role] });
        }
      }
      const screenOf = screenNamed(merged.screens, shape);
      const skipped = done.find((item) => item.forcing.skipped)?.forcing.skipped;
      return {
        ...(skipped ? { skipped } : {}),
        tries: done.reduce((sum, item) => sum + item.forcing.tries, 0),
        blockedWrites: done.reduce((sum, item) => sum + item.forcing.blockedWrites, 0),
        seconds: Math.round(Math.max(...done.map((item) => item.seconds))),
        recovered: recovered.size,
        controls: [...left.values()].map(({ control, path, state, roles }) => {
          const screen = screenOf(path);
          const id = unique(`${screen}.${slug(control.name!) || control.kind}`, ids);
          return { id, screen, kind: control.kind, name: control.name!, layer: control.layer, roles, state };
        }),
      };
    },
  };
}
