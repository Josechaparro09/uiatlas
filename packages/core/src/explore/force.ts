// Forces component state in React's development build to see what else a screen can show. What shows
// up this way is only a lead: a control counts when a real path to it is replayed. Nothing is ever
// clicked in a forced state, and nothing but reading is let out of the browser.
import { readFile } from 'node:fs/promises';
import type { Project } from '../config.ts';
import { collectFiles } from '../scan/files.ts';
import { replay, type Action, type Replay, type Snapshot } from './session.ts';

export interface ForceTarget {
  route: string;
  steps: Action[];
}

export interface Forced {
  key: string;
  control: Snapshot['controls'][number];
  path: string;
  // What was set for it to show.
  state: string;
  target: ForceTarget;
}

export interface Forcing {
  found: Map<string, Forced>;
  tries: number;
  // Requests that tried to change data while a state was forced.
  blockedWrites: number;
  // The buttons that send a form on each target, as keys.
  forms: Map<ForceTarget, string[]>;
  // Why nothing could be forced.
  skipped?: string;
}

type Value = number | boolean | string;
interface State {
  at: number;
  hook: number;
  component: string;
  value: Value;
}

// Stands where React's developer tools would, to be told of every tree it draws.
function hook() {
  const roots = new Map<unknown, number>();
  const renderers = new Map<number, any>();
  (window as any).__uiatlasReact = { roots, renderers };
  (window as any).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    renderers,
    supportsFiber: true,
    checkDCE() {},
    inject(renderer: unknown) {
      renderers.set(renderers.size + 1, renderer);
      return renderers.size;
    },
    onScheduleFiberRoot() {},
    onCommitFiberRoot(id: number, root: unknown) {
      roots.set(root, id);
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
    setStrictMode() {},
  };
}

// The numbers, booleans and strings that components keep, or why they cannot be set. Given a change,
// it makes it.
function states(change?: { at: number; hook: number; value: Value }): { states: State[]; skipped?: string } {
  const react = (window as any).__uiatlasReact;
  if (!react?.roots.size) return { states: [], skipped: 'not a React app' };
  const found: State[] = [];
  let at = 0;
  for (const [root, id] of react.roots) {
    const renderer = react.renderers.get(id);
    if (!renderer?.overrideHookState) return { states: [], skipped: 'a compiled React build: states can only be forced in the development build' };
    const queue = [(root as any).current];
    while (queue.length) {
      const fiber = queue.pop();
      if (fiber.sibling) queue.push(fiber.sibling);
      if (fiber.child) queue.push(fiber.child);
      // Function components, plain, memoised or forwarding a ref.
      if (![0, 11, 14, 15].includes(fiber.tag)) continue;
      const component = fiber.type?.displayName || fiber.type?.name || fiber.type?.render?.name || 'component';
      let state = fiber.memoizedState;
      for (let index = 0; state && typeof state === 'object' && 'next' in state; index++, state = state.next) {
        const value = state.memoizedState;
        if (!state.queue || !['number', 'boolean', 'string'].includes(typeof value)) continue;
        found.push({ at, hook: index, component, value });
        if (change && change.at === at && change.hook === index) renderer.overrideHookState(fiber, index, [], change.value);
      }
      at++;
    }
  }
  return { states: found };
}

export interface Source {
  // The strings the source compares a variable with, by what the variable starts as.
  strings: Map<string, Set<string>>;
  // The names the app's own components may have.
  components: Set<string>;
}

export async function readSource(project: Project): Promise<Source> {
  const { scripts } = await collectFiles(project.dir, project.source);
  const found = new Map<string, Set<string>>();
  const components = new Set<string>();
  for (const file of scripts) {
    const code = await readFile(file, 'utf8');
    for (const [, name] of code.matchAll(/\b(?:function|const|class)\s+([A-Z]\w*)/g)) components.add(name!);
    const compared = new Map<string, Set<string>>();
    const note = (name: string, value: string) => compared.set(name, (compared.get(name) ?? new Set()).add(value));
    for (const [, name, value] of code.matchAll(/([\w.]+)\s*[!=]==?\s*['"]([^'"\n]{0,40})['"]/g)) note(name!, value!);
    for (const [, name, body] of code.matchAll(/switch\s*\(\s*([\w.]+)\s*\)\s*\{([\s\S]*?)\n\s*\}/g)) {
      for (const [, value] of body!.matchAll(/case\s+['"]([^'"\n]{0,40})['"]/g)) note(name!, value!);
    }
    for (const [, name, value] of code.matchAll(/\[\s*(\w+)\s*(?:,\s*\w+\s*)?\]\s*=\s*(?:React\.)?useState(?:<[^>]*>)?\(\s*['"]([^'"\n]{0,40})['"]/g)) {
      if (compared.has(name!)) note(name!, value!);
    }
    for (const values of compared.values()) {
      for (const value of values) found.set(value, new Set([...(found.get(value) ?? []), ...values]));
    }
  }
  return { strings: found, components };
}

// Of the components of libraries, only those that lead through something hold state worth forcing;
// the rest keep what is open or focused.
const STEPPED = /wizard|step|tabs|form|flow/i;

// The app's own first, so that they are tried while there is time.
function worthForcing(list: State[], { components }: Source): State[] {
  const own = list.filter((state) => components.has(state.component));
  return [...own, ...list.filter((state) => !components.has(state.component) && STEPPED.test(state.component))];
}

function candidates({ value }: State, strings: Map<string, Set<string>>): Value[] {
  if (typeof value === 'boolean') return [!value];
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 && value <= 20 ? [...new Set([value + 1, 0, 1, 2, 3, 4])].filter((other) => other !== value) : [];
  return [...(strings.get(value) ?? [])].filter((other) => other !== value).slice(0, 8);
}

export async function force(
  run: Replay,
  targets: ForceTarget[],
  options: { known: Set<string>; source: Source; tries: number; deadline: number },
): Promise<Forcing> {
  const result: Forcing = { found: new Map(), tries: 0, blockedWrites: 0, forms: new Map() };
  // Each target gets its share of the time that is left, so that the first ones do not take it all.
  let until = options.deadline;
  const spent = () => result.tries >= options.tries || Date.now() > until;
  for (const [index, target] of targets.entries()) {
    until = Date.now() + (options.deadline - Date.now()) / (targets.length - index);
    // What was already tried on this screen, so that a reload goes on from there.
    const tried = new Set<string>();
    let broken = true;
    // A page that breaks every time is given up on.
    for (let load = 0; broken && load < 12 && !spent() && !result.skipped; load++) {
      broken = false;
      const inspect: Replay['inspect'] = async ({ page, settle, read }) => {
        let failed = false;
        page.on('pageerror', () => (failed = true));
        const first = await page.evaluate(states, undefined);
        if (first.skipped) return void (result.skipped = first.skipped);
        const base = await read();
        result.forms.set(target, base.controls.flatMap((control) => (control.kind === 'button' && control.submits && control.form !== null ? [control.key] : [])));
        const shown = (snapshot: Snapshot) => JSON.stringify(snapshot.controls.map((control) => control.key));
        const before = shown(base);
        const seen = new Set(base.controls.map((control) => control.key));
        const set = async (state: State, value: Value) => {
          await page.evaluate(states, { at: state.at, hook: state.hook, value });
          await settle();
        };
        // What the state brings up that no exploration saw; undefined when the page broke.
        const look = async (said: string) => {
          const snapshot = await read();
          if (failed || !snapshot.controls.length) return undefined;
          let fresh = 0;
          for (const control of snapshot.controls) {
            if (seen.has(control.key) || control.name === null || control.message) continue;
            seen.add(control.key);
            fresh++;
            if (!options.known.has(control.key) && !result.found.has(control.key)) {
              result.found.set(control.key, { key: control.key, control, path: snapshot.path, state: said, target });
            }
          }
          return fresh;
        };
        const same = (a: State, b: State) => a.component === b.component && a.hook === b.hook;
        for (const state of worthForcing(first.states, options.source)) {
          for (const value of candidates(state, options.source.strings)) {
            const id = `${state.at}.${state.hook}=${value}`;
            if (tried.has(id)) continue;
            if (spent()) return;
            tried.add(id);
            result.tries++;
            const said = `${state.component} state ${state.hook + 1} = ${JSON.stringify(value)}`;
            await set(state, value);
            const fresh = await look(said);
            if (fresh === undefined) return void (broken = true);
            // One level deeper, only from a state that showed something: what it brought up with it.
            if (fresh) {
              const inner = (await page.evaluate(states, undefined)).states.filter((other) => !first.states.some((old) => same(old, other)));
              for (const next of worthForcing(inner, options.source)) {
                for (const deeper of candidates(next, options.source.strings)) {
                  if (spent()) return;
                  result.tries++;
                  await set(next, deeper);
                  if ((await look(`${said}, then ${next.component} state ${next.hook + 1} = ${JSON.stringify(deeper)}`)) === undefined) return void (broken = true);
                  await set(next, next.value);
                }
              }
            }
            await set(state, state.value);
            if (failed || shown(await read()) !== before) return void (broken = true);
          }
        }
      };
      // A state may leave the page unable to answer at all, which a fresh one puts right.
      await replay({ ...run, init: hook, inspect, refused: () => result.blockedWrites++ }, target.route, target.steps).catch(() => (broken = true));
    }
  }
  return result;
}
