// The "live" engine. It keeps a few pages open and goes on from where each of them is, instead of
// starting every path in a fresh one. A path is only walked again when no page shows what it starts
// from. A way that was not walked as recorded, one step after the other, is walked again afterwards
// in pages loaded afresh, since a page that was kept may show what a fresh one would not.
import type { Crawl, Path } from './crawl.ts';
import type { Gate } from './gate.ts';
import { routeOf } from './identity.ts';
import { isField, openSession, type Action, type Replay, type Session, type Snapshot } from './session.ts';

// Pages each role keeps.
export const KEPT = 4;
// How far into the queue a page looks for what it can go on with.
const AHEAD = 200;
// Looks, a moment apart, for what a path says is there before it is taken not to be.
const LOOKS = 5;

const idOf = (route: string, steps: Action[]) => JSON.stringify([route, steps.map(({ type, key, value, row }) => [type, key, value, row])]);

// What tells whether a page is where a path left it: the screen, its tab, the dialogs and menus over
// it, and what its fields hold.
const stateOf = (snapshot: Snapshot, shape: (path: string) => string) => ({
  screen: shape(snapshot.path),
  tab: snapshot.tab ?? '',
  layers: [...new Set(snapshot.controls.flatMap((control) => control.layer ?? []))].sort(),
  fields: snapshot.controls
    .filter(isField)
    .map((field) => JSON.stringify([field.key, field.filled, field.options?.find((option) => option.selected)?.label]))
    .sort(),
});
type State = ReturnType<typeof stateOf>;

const same = (one: State, other: State) =>
  one.screen === other.screen && one.tab === other.tab && one.layers.join('\n') === other.layers.join('\n') && one.fields.join('\n') === other.fields.join('\n');

const offers = (snapshot: Snapshot, next: Action) =>
  snapshot.controls.some(
    (control) => control.key === next.key && (next.type === 'complete' || !control.disabled) && (next.row === undefined || !!control.row?.text.includes(next.row)),
  );

interface Kept {
  // What the session reads of its run when it works, set anew for each path.
  run: Replay;
  session?: Session;
  route: string;
  // Where the page is, as last read.
  state?: State | undefined;
  snapshot?: Snapshot | undefined;
  // What was done since its route was last opened.
  trace: Action[];
  busy: boolean;
  // Signed out, or left by something that failed: only a load puts it right.
  broken: boolean;
  // It changed data: what it keeps in memory is no longer what the app holds.
  wrote: boolean;
  // Everything since its route was opened was done as recorded, one step after the other.
  straight?: boolean;
}

export function livePages(run: Replay, clean: () => Promise<void>, kept = KEPT) {
  const shape = run.shape!;
  const pages: Kept[] = [];
  // What the page showed after each path, and what was really done the first time it was not only
  // what the path says.
  const known = new Map<string, State>();
  const really = new Map<string, Action[]>();
  // The screen a route was found to show when loaded, which is another one where it redirects.
  const homes = new Map<string, string>();
  // What was seen at the end of a way that was walked as recorded.
  const proven = new Map<string, Set<string>>();
  const score = (page: Kept, path: Path) => {
    if (page.broken || page.route !== path.route || !page.snapshot) return 0;
    const next = path.steps.at(-1);
    if (!next) return 1;
    const want = known.get(idOf(path.route, path.steps.slice(0, -1)));
    return want && same(page.state!, want) && offers(page.snapshot, next) ? 100 + path.steps.length : 10;
  };

  // Which of the paths waiting suits a free page best; the first one when none does.
  const choose = (queue: Path[]) => {
    const free = pages.filter((page) => !page.busy);
    let [best, at] = [0, 0];
    for (let index = 0; index < Math.min(queue.length, AHEAD); index++) {
      for (const page of free) {
        const worth = score(page, queue[index]!);
        if (worth > best) [best, at] = [worth, index];
      }
    }
    return at;
  };

  const take = (path: Path): Kept => {
    const free = pages.filter((page) => !page.busy);
    const best = free.map((page) => ({ page, worth: score(page, path) })).sort((a, b) => b.worth - a.worth)[0];
    let page = best && (best.worth > 1 || pages.length >= kept) ? best.page : undefined;
    if (!page) pages.push((page = { run: { ...run, fast: true }, route: '', trace: [], busy: false, broken: false, wrote: false }));
    page.busy = true;
    return page;
  };

  // Data another path changed may be why this one fails: with the data put back it is walked once more.
  async function walk(page: Kept, path: Path, again = false): Promise<Snapshot> {
    try {
      return await reach(page, path, again);
    } catch (error) {
      page.broken = page.wrote = true;
      if (again || /closed|crashed/i.test((error as Error).message)) throw error;
      return walk(page, path, true);
    }
  }

  async function reach(page: Kept, path: Path, again: boolean): Promise<Snapshot> {
    const session = (page.session ??= await openSession(page.run));
    const { route, steps } = path;
    const next = steps.at(-1);
    const prefix = steps.slice(0, -1);
    // "before" is what was done on the page before this path's last steps, of which "done" are not
    // done again.
    const finish = (before: Action[], done: number) => {
      const result = session.result();
      const traced = (path: Action[]) => (done || before.length ? { trace: [...before, ...path.slice(done)] } : {});
      page.route = route;
      page.snapshot = result;
      page.state = stateOf(result, shape);
      page.trace = [...before, ...result.taken!.slice(done)];
      page.broken = !!result.signedOut;
      known.set(idOf(route, result.taken!), page.state);
      const keep = (path: Action[]) => {
        const id = idOf(route, path);
        const { trace } = traced(path);
        if (trace && !really.has(id)) really.set(id, trace);
      };
      keep(result.taken!);
      // Walked as recorded: what shows there is where its way says.
      page.straight = !before.length || (!!page.straight && idOf(route, before) === idOf(route, result.taken!.slice(0, done)));
      if (!done) page.straight = !before.length;
      const prove = (way: Action[], snapshot: Snapshot) => {
        const id = idOf(route, way);
        const keys = proven.get(id) ?? new Set<string>();
        proven.set(id, keys);
        for (const control of snapshot.controls) keys.add(control.key);
      };
      if (page.straight) {
        prove(result.taken!, result);
        for (const state of result.states!) prove(state.path ?? result.taken!.slice(0, state.steps), state.snapshot);
      }
      for (const state of result.states!) {
        const way = state.path ?? result.taken!.slice(0, state.steps);
        const id = idOf(route, way);
        if (!known.has(id)) known.set(id, stateOf(state.snapshot, shape));
        state.snapshot = { ...state.snapshot, ...traced(way) };
        keep(way);
      }
      return { ...result, ...traced(result.taken!) };
    };

    const want = next && known.get(idOf(route, prefix));
    // From where it is, or from where Escape leaves it.
    if (next && want && !page.broken && page.route === route && page.snapshot) {
      try {
        let now = await session.refresh();
        for (let press = 0; press < 2 && stateOf(now, shape).layers.some((layer) => !want.layers.includes(layer)); press++) {
          page.straight = false;
          await session.page.keyboard.press('Escape');
          await session.settle();
          now = await session.refresh();
        }
        if (same(stateOf(now, shape), want) && offers(now, next)) {
          const before = page.trace;
          session.begin(prefix);
          await session.perform([next]);
          return finish(before, prefix.length);
        }
      } catch {
        page.broken = true;
      }
    }
    // By changing the address inside the app and doing the steps again. The same address again would
    // leave what the screen holds, so an address with no screen is gone to first.
    if (page.snapshot && !page.broken) {
      try {
        // Data this page changed is put back before anything else is looked at.
        await clean();
        page.wrote = false;
        // A screen is let go by showing another; only where the page is on it already is one needed.
        if (page.route === route && shape(page.snapshot.path) === (homes.get(route) ?? shape(route))) await session.leave();
        await session.start(route, 'move', !next);
        if (shape(routeOf(session.page.url())) === (homes.get(route) ?? shape(route))) {
          await session.perform(steps);
          return finish([], 0);
        }
      } catch {
        // A load is tried next, which is what a replay does.
      }
    }
    const load = async () => {
      await clean();
      page.broken = true;
      await session.start(route, 'load', !next);
      page.broken = page.wrote = false;
      homes.set(route, shape(session.current().path));
    };
    try {
      await load();
      await session.perform(steps);
      return finish([], 0);
    } catch (error) {
      // What the path starts from may only show after more than it says: what was done then is done.
      const way = next && really.get(idOf(route, prefix));
      if (!way) throw error;
      await load();
      await session.perform(way);
      session.begin(prefix);
      await session.perform([next]);
      page.straight = false;
      return finish(way, prefix.length);
    }
  }

  return {
    proven,
    choose,
    async replay(path: Path, beforeWrite: () => Promise<void>): Promise<Snapshot> {
      const page = take(path);
      page.run.variant = path.variant;
      page.run.beforeWrite = async () => {
        page.wrote = true;
        await beforeWrite();
      };
      try {
        return await walk(page, path);
      } catch (error) {
        page.broken = true;
        // A page that no longer answers is closed, and another opened in its place.
        if (/closed|crashed/i.test((error as Error).message)) {
          await page.session?.close().catch(() => {});
          delete page.session;
          page.snapshot = undefined;
        }
        throw error;
      } finally {
        page.busy = false;
      }
    },
    async close() {
      await Promise.all(pages.map((page) => page.session?.close()));
      pages.length = 0;
    },
  };
}

export type LivePages = ReturnType<typeof livePages>;

// How the recorded ways stand, counted by control.
export interface Verified {
  // Walked while exploring, as recorded, and the control seen at its end.
  exploring: number;
  // Walked again afterwards, in pages loaded afresh, and seen.
  again: number;
  // Walked again for another role that expects the same controls there.
  shared: number;
  // Announced after an action: the action is what there is to walk.
  messages: number;
  notConfirmed: number;
}

export interface Explored {
  run: Replay;
  found: Crawl;
  proven: Map<string, Set<string>>;
}

interface Way {
  path: Path;
  keys: string[];
}

// Walks the ways and tells what was seen at the end of each, and of those on the way to it. With
// "kept", a page is loaded again for the next way, so that the code stays in the browser's cache;
// without, each way has a context of its own.
async function walkAll(run: Replay, ways: Map<string, Way>, gate: Gate, pages: number, kept: boolean) {
  const shape = run.shape!;
  const seen = new Map<string, Set<string>>();
  const covered = new Set<string>();
  // The longest first, since they cover the shorter ones.
  const chosen = [...ways.values()]
    .map((way) => way.path)
    .sort((a, b) => b.steps.length - a.steps.length)
    .filter((path) => {
      if (covered.has(idOf(path.route, path.steps))) return false;
      for (let length = 0; length <= path.steps.length; length++) covered.add(idOf(path.route, path.steps.slice(0, length)));
      return true;
    });
  let next = 0;
  const worker = async () => {
    let session: Session | undefined;
    let write = async () => {};
    const own: Replay = { ...run, fast: false, beforeWrite: () => write() };
    while (next < chosen.length) {
      const path = chosen[next++]!;
      await gate(async (beforeWrite) => {
        write = beforeWrite;
        let done = 0;
        const look = (snapshot: Snapshot, id: string) => {
          const keys = seen.get(id) ?? new Set<string>();
          seen.set(id, keys);
          for (const control of snapshot.controls) keys.add(control.key);
        };
        const here = async () => {
          const id = idOf(path.route, path.steps.slice(0, done));
          look(session!.current(), id);
          for (let again = 0; again < LOOKS && ways.get(id)?.keys.some((key) => !seen.get(id)!.has(key)); again++) {
            await new Promise((resume) => setTimeout(resume, 200));
            look(await session!.refresh(), id);
          }
        };
        try {
          session ??= await openSession(own);
          await session.start(path.route, 'load', !path.steps.length);
          await here();
          for (const step of path.steps) {
            await session.perform([step]);
            done++;
            await here();
          }
          // What showed only while a form was being filled.
          const result = session.result();
          for (const state of result.states!) look(state.snapshot, idOf(path.route, state.path ?? result.taken!.slice(0, state.steps)));
        } catch {
          // What lies past the step that failed was not reached; the page is not trusted again.
          await session?.close().catch(() => {});
          session = undefined;
        }
        if (!kept) {
          await session?.close();
          session = undefined;
        }
      });
    }
    await session?.close();
  };
  await Promise.all(Array.from({ length: Math.min(pages, chosen.length) }, worker));
  return (id: string, key: string) => seen.get(id)?.has(key) ?? false;
}

// Confirms the recorded ways that exploring did not walk as recorded: in pages loaded afresh, and
// what does not show there in a context of its own, once by the way recorded and then by the way that
// was really taken. What no way leads to is given none.
export async function verify(roles: Explored[], loose: Gate, strict: Gate, concurrency: number): Promise<Verified> {
  const count: Verified = { exploring: 0, again: 0, shared: 0, messages: 0, notConfirmed: 0 };
  // The controls expected at the end of each way, for each role, where exploring did not show them.
  const wanted = roles.map(({ found, proven }) => {
    const ways = new Map<string, Way>();
    for (const sighting of found.sightings.values()) {
      const id = idOf(sighting.reach.route, sighting.reach.steps);
      if (sighting.control.message) count.messages++;
      else if (proven.get(id)?.has(sighting.key)) count.exploring++;
      else {
        const way = ways.get(id) ?? { path: sighting.reach, keys: [] };
        ways.set(id, way);
        way.keys.push(sighting.key);
      }
    }
    return ways;
  });

  // A way that an earlier role walks for the same controls is not walked again.
  const owner = new Map<string, number>();
  const own = wanted.map((ways, role) => {
    const mine = new Map<string, Way>();
    for (const [id, way] of ways) {
      const signature = JSON.stringify([id, [...way.keys].sort()]);
      if (!owner.has(signature)) owner.set(signature, role);
      if (owner.get(signature) === role) mine.set(id, way);
    }
    return mine;
  });
  const each = Math.max(2, Math.ceil(concurrency / Math.max(1, own.filter((ways) => ways.size).length)));
  const held = await Promise.all(roles.map(({ run }, role) => walkAll(run, own[role]!, loose, each, true)));

  const doubted: string[][] = roles.map(() => []);
  for (const [role, ways] of wanted.entries()) {
    for (const [id, way] of ways) {
      const by = owner.get(JSON.stringify([id, [...way.keys].sort()]))!;
      for (const key of way.keys) {
        if (!held[by]!(id, key)) doubted[role]!.push(key);
        else if (by === role) count.again++;
        else count.shared++;
      }
    }
  }

  for (const [role, { run, found }] of roles.entries()) {
    let left = doubted[role]!;
    const lost: string[] = [];
    for (const traced of [false, true]) {
      const ways = new Map<string, Way>();
      const by: { key: string; path: Path }[] = [];
      for (const key of left) {
        const reach = found.sightings.get(key)!.reach;
        const trace = traced ? reach.trace : reach.steps;
        if (!trace || (traced && idOf(reach.route, trace) === idOf(reach.route, reach.steps))) {
          lost.push(key);
          continue;
        }
        const path = { ...reach, steps: trace, depth: trace.length, trace: reach.trace };
        const id = idOf(path.route, trace);
        const way = ways.get(id) ?? { path, keys: [] };
        ways.set(id, way);
        way.keys.push(key);
        by.push({ key, path });
      }
      left = [];
      if (!by.length) break;
      const seen = await walkAll(run, ways, strict, concurrency, false);
      for (const { key, path } of by) {
        if (seen(idOf(path.route, path.steps), key)) {
          found.sightings.get(key)!.reach = path;
          count.again++;
        } else left.push(key);
      }
    }
    for (const key of [...lost, ...left]) {
      const sighting = found.sightings.get(key)!;
      sighting.unheld = true;
      count.notConfirmed++;
      found.failures.push({ path: sighting.reach, error: `walked again, this does not show ${sighting.control.name ? `"${sighting.control.name}"` : `a ${sighting.control.kind}`}` });
    }
  }
  return count;
}

// A kept page stacks what it announces, and goes on showing it: a message that holds another, or that
// was recorded before on another screen, is that one again.
export function unstack(found: Crawl) {
  const messages = [...found.sightings.values()]
    .filter((sighting) => sighting.control.message)
    .map((sighting) => ({ sighting, text: (sighting.control.name ?? '').replace(/\s+/g, '') }));
  const told = new Set<string>();
  for (const { sighting, text } of messages) {
    if (told.has(text) || messages.some((other) => other.text && other.text.length < text.length && text.includes(other.text))) found.sightings.delete(sighting.key);
    told.add(text);
  }
}
