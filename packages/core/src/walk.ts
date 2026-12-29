// Walks a map written from the source: each way once, and tells what is not as the map says.
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import type { Browser, Page } from 'playwright';
import { checkMap } from './check.ts';
import { UserError, type Project } from './config.ts';
import { targetOf } from './describe.ts';
import { dataGate } from './explore/gate.ts';
import { screenPath } from './explore/identity.ts';
import { pageText, type Seen } from './explore/in-page.ts';
import { launchBrowser, resetWarning, type ExploreResult } from './explore/index.ts';
import { matchesPath } from './explore/paths.ts';
import { allowedOrigins, BlockedLog } from './explore/safety.ts';
import { arrived, assertAnswers, closeOpened, look, openPage, reset, type Snapshot } from './explore/session.ts';
import { announces, bare, called, locate, perform, strict, tells, waitFor, type Mapped } from './locate.ts';
import { normalise } from './kinds.ts';
import { readMap, readNotes } from './map-files.ts';
import { report } from './report/index.ts';
import { explains } from './report/notes.ts';
import { scan } from './scan/index.ts';
import type { Control, Notes, Screen, Step } from './schema.ts';
import { positionAt, sources, type Problem } from './source.ts';

export interface RoleResult {
  status: 'confirmed' | 'not shown' | 'way failed';
  // The step of the way that failed, from 1.
  step?: number;
  message?: string;
  // The control on screen that is most like the one looked for.
  closest?: string;
  // What was on screen then.
  onScreen?: string[];
}

export interface WalkedControl {
  // What the result holds for: the control, its way and the controls its way uses.
  signature: string;
  roles: Record<string, RoleResult>;
  // Where it was found, when the map tells it by a pattern or by nothing.
  locator?: string;
}

export interface NotInMap {
  screen: string;
  kind: string;
  name: string | null;
  // Set when the map has it but does not give it this role.
  id?: string;
  roles: string[];
  way: string[];
  // Set when it takes clicks but does not look like a control, as the headings of some libraries.
  listens?: true;
}

export interface Walk {
  version: '1';
  controls: Record<string, WalkedControl>;
  notInMap: NotInMap[];
  // Controls of the source that no control of the map stands for.
  // "unread" are the files that cannot be read, so what they have is not compared.
  source: { certain: string[]; possible: string[]; unread: string[] };
}

export interface WalkResult extends Walk {
  problems: string[];
  // Controls walked in this run, and those left as an earlier run confirmed them.
  walked: number;
  kept: number;
  ok: boolean;
  text: string;
}

export interface WalkOptions {
  // Screens to walk; all when none is given.
  ids?: string[];
  // Also what an earlier run confirmed and has not changed.
  all?: boolean;
  browser?: Browser;
  // Milliseconds a control may take to show up after the page has settled.
  patience?: number;
}

const PATIENCE = 1500;
const PAGES = 8;
const ON_SCREEN = 40;
const sleep = (ms: number) => new Promise((resume) => setTimeout(resume, ms));

const LAYOUT = /^_?layout$/;

const AS_TEXT = 'it is on the page only as text, which is no control and no message: leave it out of the map, a flow can still check the text';

// Kinds that a reader of the source may take for each other. A way goes on through them; the control
// itself is still told as it is on screen.
const ALIKE: Partial<Record<Control['kind'], Control['kind'][]>> = {
  date: ['textbox', 'combobox', 'button'],
  textbox: ['date', 'combobox'],
  combobox: ['textbox', 'button'],
  button: ['menuitem', 'link'],
  menuitem: ['button', 'link'],
  link: ['button', 'menuitem'],
  checkbox: ['other'],
  other: ['button', 'checkbox'],
};

interface Wanted extends Mapped {
  role: string;
  // The steps to the state that shows the control.
  way: Step[];
  result?: RoleResult;
}

export async function walk(project: Project, options: WalkOptions = {}): Promise<WalkResult> {
  const origin = new URL(project.baseUrl).origin;
  if (!allowedOrigins(project).has(origin)) {
    throw new UserError(`Refusing to walk: the origin of "baseUrl" (${origin}) is not in "allow". Add it to "allow" in config.json.`);
  }
  const map = await readMap(project.dir);
  // Read first, so that a mistake in it does not cost a walk.
  const notes = await readNotes(project);
  const shown = (file: string) => (relative(process.cwd(), file) || file).replaceAll('\\', '/');
  const written = (p: Problem) => `${shown(p.file)}:${p.line}:${p.column} ${p.warning ? 'warning: ' : ''}${p.message}`;
  const unknown = (options.ids ?? []).find((id) => !map.screens.some((screen) => screen.id === id));
  if (unknown && !map.screenProblems.length) throw new UserError(`There is no screen "${unknown}" in ${project.dir}/screens.`);
  if (map.screenProblems.length || !map.screens.length) {
    const problems = map.screenProblems.map(written);
    const text = problems.length ? [...problems, 'Nothing was walked. Fix these files and walk again.'].join('\n') : `No screens in ${shown(project.dir)}/screens to walk.`;
    return { version: '1', controls: {}, notInMap: [], source: { certain: [], possible: [], unread: [] }, problems, walked: 0, kept: 0, ok: false, text };
  }
  const problems = checkMap({ screens: map.screens, flows: [] }).map(written);

  const byId = new Map<string, Mapped>(
    map.screens.flatMap((screen) =>
      screen.controls.map((control) => {
        const paths = [screen.path, ...(control.alsoOn ?? []).flatMap((id) => map.screens.find((other) => other.id === id)?.path ?? [])];
        return [control.id, { control, screen, paths }] as const;
      }),
    ),
  );
  // A pattern that is nothing but data does not stand for what another control is called.
  const others = [...byId.values()].map((each) => each.control).filter((control) => control.name !== null || (control.pattern !== undefined && !bare(control)));
  for (const mapped of byId.values()) if (mapped.control.name === null && bare(mapped.control)) mapped.taken = others;
  const previous = await readFile(join(project.dir, 'walk.json'), 'utf8')
    .then((text) => JSON.parse(text) as Walk)
    .catch(() => undefined);

  const controls: Walk['controls'] = { ...previous?.controls };
  for (const id of Object.keys(controls)) if (!byId.has(id)) delete controls[id];
  const wanted: Wanted[] = [];
  const kept = new Set<string>();
  for (const mapped of byId.values()) {
    const { control, screen } = mapped;
    if (options.ids?.length && !options.ids.includes(screen.id)) continue;
    const way = wayOf(control, screen);
    const signature = signatureOf(control, way, byId);
    // By what was found, not by the mark in the file, which is gone when the file is written again.
    const known = controls[control.id];
    if (!options.all && known?.signature === signature && control.roles.every((role) => known.roles[role]?.status === 'confirmed')) {
      kept.add(control.id);
      continue;
    }
    controls[control.id] = { signature, roles: {} };
    for (const role of control.roles) wanted.push({ ...mapped, role, way });
  }

  const log: Log = { sightings: [], layers: new Map(), openers: new Map(), dataNames: new Set(), places: new Set(), locators: new Map(), kept };
  if (wanted.length) {
    await assertAnswers(project);
    const browser = options.browser ?? (await launchBrowser(project.browser, project.allow));
    try {
      const patience = options.patience ?? PATIENCE;
      await walkWays(project, browser, wanted, byId, map.screens, log, patience, PAGES);
      // What ran out of time beside other pages is walked once more, one way after the other.
      const late = wanted.filter((item) => item.result!.message?.includes('Timeout'));
      if (late.length) {
        for (const item of late) delete item.result;
        await walkWays(project, browser, late, byId, map.screens, log, patience, 1);
      }
    } finally {
      if (!options.browser) await browser.close();
    }
  }
  for (const item of wanted) controls[item.control.id]!.roles[item.role] = item.result!;
  for (const [id, locator] of log.locators) controls[id]!.locator = locator;

  const confirmed = new Set([...kept, ...wanted.map((item) => item.control.id).filter((id) => Object.values(controls[id]!.roles).every((result) => result.status === 'confirmed'))]);
  await confirm(map.screens, controls, confirmed);
  const { source, unclear } = await missingFromMap(project, map.screens, notes);
  const extras = extrasOf(log);
  // What an earlier run saw on screens this one did not walk still stands, unless the map has it by now.
  if (kept.size && previous) extras.push(...previous.notInMap.filter((item) => !extras.some((other) => keyOfExtra(other) === keyOfExtra(item)) && !inMap(item, byId, log)));
  const walked: Walk = { version: '1', controls, notInMap: extras, source };
  await writeFile(join(project.dir, 'walk.json'), `${JSON.stringify(walked, null, 2)}\n`);

  const count = new Set(wanted.map((item) => item.control.id)).size;
  const ok = !problems.length && Object.values(controls).every((each) => Object.values(each.roles).every((result) => result.status === 'confirmed'));
  const warning = resetWarning(project);
  const text = [...(warning ? [warning] : []), ...problems, ...summarise(wanted, extras, source, unclear, count, kept.size, byId)].join('\n');
  return { ...walked, problems, walked: count, kept: kept.size, ok, text };
}

// The steps to the state that shows a control: its way without the step that uses it.
function wayOf(control: Control, screen: Screen): Step[] {
  const steps = [...(control.reach ?? [])];
  const last = steps.at(-1);
  if (last && !('goto' in last) && !('waitFor' in last) && targetOf(last) === control.id) steps.pop();
  return steps[0] && 'goto' in steps[0] ? steps : [{ goto: screen.example ?? screen.path }, ...steps];
}

// What a result depends on, as the map says it. A change in the app is not seen in this.
function signatureOf(control: Control, way: Step[], byId: Map<string, Mapped>): string {
  const told = ({ name, pattern, aliases, kind, guide }: Control) => [name, pattern, aliases, kind, guide];
  const used = way.map((step) => {
    const target = 'goto' in step ? undefined : byId.get(targetOf(step)!)?.control;
    return target && told(target);
  });
  return createHash('sha256')
    .update(JSON.stringify([told(control), control.roles, way, used]))
    .digest('hex')
    .slice(0, 16);
}

const idOf = (steps: Step[]) => JSON.stringify(steps.map((step) => ({ ...step, instruction: undefined, effect: undefined })));

const described = (seen: Seen) => `${seen.kind} ${seen.name ? `"${seen.name}"` : '(no name)'}`;

const onScreenOf = (seen: Seen[]) => [...new Set(seen.filter((each) => !each.message).map(described))].slice(0, ON_SCREEN);

// The name on screen that shares the most pairs of letters with the one looked for.
function closestTo(control: Control, seen: Seen[]): string | undefined {
  const pairs = (text: string) => new Set(Array.from({ length: Math.max(0, text.length - 1) }, (_, i) => text.slice(i, i + 2)));
  const target = pairs(normalise(control.name ?? control.pattern ?? ''));
  let best: { line: string; score: number } | undefined;
  for (const each of seen) {
    if (!each.name) continue;
    const own = pairs(normalise(each.name));
    const likeness = (2 * [...own].filter((pair) => target.has(pair)).length) / (own.size + target.size || 1);
    const score = likeness + (each.kind === control.kind ? 0.1 : 0);
    if (likeness > 0.4 && score > (best?.score ?? 0)) best = { line: described(each), score };
  }
  return best?.line;
}

async function walkWays(
  project: Project,
  browser: Browser,
  wanted: Wanted[],
  byId: Map<string, Mapped>,
  screens: Screen[],
  log: Log,
  patience: number,
  pages: number,
) {
  for (const item of wanted) {
    if (!project.roles[item.role]) item.result = { status: 'way failed', step: 0, message: `the role "${item.role}" is not in "roles" of config.json` };
  }
  // Each way of a role once. The longest are walked, and the states on the way read in passing.
  const byRole = Map.groupBy(
    wanted.filter((item) => !item.result),
    (item) => item.role,
  );
  const queue = [...byRole].flatMap(([role, items]) => {
    const ways = new Map(items.map((item) => [idOf(item.way), item.way]));
    const covered = new Set<string>();
    const chosen = [...ways.values()]
      .sort((a, b) => b.length - a.length)
      .filter((way) => {
        if (covered.has(idOf(way))) return false;
        for (let length = 1; length <= way.length; length++) covered.add(idOf(way.slice(0, length)));
        return true;
      });
    return chosen.map((way) => ({ role, way }));
  });
  const states = new Map([...byRole].map(([role, items]) => [role, Map.groupBy(items, (item) => idOf(item.way))]));
  // Steps that failed, so that no other way walks into them again.
  const failed = new Map<string, { step: number; message: string; onScreen: string[]; seen: Seen[] }>();
  const read = new Set<string>();
  const gate = dataGate(pages, project.reset ? () => reset(project) : undefined);
  const cache = new Map();

  const worker = async () => {
    const open = new Map<string, Awaited<ReturnType<typeof openPage>> & { used: boolean }>();
    let write = async () => {};
    while (queue.length) {
      // A page of the same role as the one just walked keeps what the browser has.
      const at = Math.max(0, queue.findIndex((each) => open.has(each.role)));
      const { role, way } = queue.splice(at, 1)[0]!;
      const past = (length: number) => failed.get(`${role}|${idOf(way.slice(0, length))}`);
      const lose = (from: number, failure: NonNullable<ReturnType<typeof past>>, control?: Control) => {
        for (let length = from; length <= way.length; length++) {
          for (const item of states.get(role)!.get(idOf(way.slice(0, length))) ?? []) {
            const closest = closestTo(control ?? item.control, failure.seen);
            item.result ??= { status: 'way failed', step: failure.step, message: failure.message, onScreen: failure.onScreen, ...(closest ? { closest } : {}) };
          }
        }
      };
      const known = way.findIndex((_, index) => past(index + 1));
      // Nothing of the way before the failed step is left to read.
      if (known >= 0 && Array.from({ length: known }, (_, index) => `${role}|${idOf(way.slice(0, index + 1))}`).every((key) => read.has(key))) {
        lose(known + 1, past(known + 1)!);
        continue;
      }
      await gate(async (beforeWrite) => {
        write = beforeWrite;
        let session = open.get(role);
        let step = 0;
        try {
          if (!session) {
            const settings = project.roles[role]!;
            const run = {
              project,
              browser,
              role: { name: role, query: settings.query ?? {}, storageState: settings.storageState },
              blocked: new BlockedLog(),
              cache,
              beforeWrite: () => write(),
              // What ran out of time is walked again with the app's own clock.
              fast: pages > 1,
            };
            open.set(role, (session = { ...(await openPage(run)), used: false }));
          }
          const { page, settle, goto, restore } = session;
          if (session.used) await restore();
          session.used = true;
          let before = new Set<string | null>();
          // What was open when the step before this one was taken.
          let earlier: Set<string | null> | undefined;
          // How many controls had come with messages by then.
          let told = 0;
          // Which control's step opened each layer that is open, and the one of the last step.
          let openers = new Map<string, string>();
          let last: string | undefined;
          for (; step < way.length; step++) {
            const current = way[step]!;
            const failure = past(step + 1);
            if (failure) return lose(step + 1, failure);
            const fail = async (message: string, control?: Control) => {
              const seen = (await look(page).catch(() => undefined))?.controls ?? [];
              const found = { step: step + 1, message, onScreen: onScreenOf(seen), seen };
              failed.set(`${role}|${idOf(way.slice(0, step + 1))}`, found);
              lose(step + 1, found, control);
            };
            if ('goto' in current) {
              // The first load of a development server may take longer than a page is given.
              await goto(current.goto).catch(() => goto(current.goto));
              before = new Set();
              earlier = undefined;
              told = 0;
              openers = new Map();
              last = undefined;
            } else {
              const id = targetOf(current)!;
              const mapped = byId.get(id);
              if (!mapped) return await fail(`it uses the control "${id}", which no screen lists`);
              // Read before the control is looked for: reading again in between would move it.
              earlier = step > 1 ? before : undefined;
              const now = await look(page);
              openers = openersOf(openers, before, now.controls, last);
              before = new Set(now.controls.map((control) => control.layer));
              told = now.brief?.length ?? 0;
              const wait = (target: Mapped) => waitFor(page, target, patience, !('waitFor' in current), 'waitFor' in current, current.row, () => closeOpened(page, settle));
              let found = await wait({ ...strict(mapped), before: earlier });
              if (typeof found === 'string') {
                const seen = (await look(page)).controls;
                const alike = (ALIKE[mapped.control.kind] ?? [])
                  .map((kind) => ({ ...strict(mapped), control: { ...strict(mapped).control, kind } }))
                  .find((other) => locate(other, seen).matches.length === 1);
                if (alike) found = await wait(alike);
              }
              if (typeof found === 'string') return await fail(`${id}: ${found}`, mapped.control);
              if ('waitFor' in current) await settle();
              else {
                let problem = await perform(page, settle, current, found.target, patience);
                // Once more: the choices of a list may not have been drawn yet.
                if (problem) {
                  await sleep(400);
                  const again = await wait({ ...strict(mapped), before: earlier });
                  if (typeof again !== 'string') problem = await perform(page, settle, current, again.target, patience);
                }
                if (problem) return await fail(`${id}: ${problem}`, mapped.control);
                await arrived(page, settle);
                last = id;
              }
            }
            const prefix = idOf(way.slice(0, step + 1));
            if (!read.has(`${role}|${prefix}`)) {
              read.add(`${role}|${prefix}`);
              await readState(page, role, way.slice(0, step + 1), states.get(role)!.get(prefix) ?? [], before, told, { openers, last }, screens, byId, log, patience);
            }
          }
        } catch (error) {
          if (error instanceof UserError) throw error;
          const message = (error as Error).message.split('\n')[0]!;
          const found = { step: step + 1, message, onScreen: [], seen: [] };
          failed.set(`${role}|${idOf(way.slice(0, step + 1))}`, found);
          lose(step + 1, found);
          await session?.context.close().catch(() => {});
          open.delete(role);
        }
      });
    }
    await Promise.all([...open.values()].map((session) => session.context.close()));
  };
  await Promise.all(Array.from({ length: Math.min(pages, queue.length) }, worker));
  // Every way was walked or cut short; what is left says so rather than nothing.
  for (const item of wanted) item.result ??= { status: 'way failed', step: 0, message: 'its way was not walked' };
}

// The control whose step opened each open layer: new after that step, and its own while it stays. A
// layer is often named after its record, and then only this tells that it is the same one.
function openersOf(kept: Map<string, string>, before: Set<string | null>, seen: Seen[], by: string | undefined): Map<string, string> {
  const open = new Map<string, string>();
  for (const { layer } of seen) {
    if (layer === null) continue;
    const opener = before.has(layer) ? kept.get(layer) : by;
    if (opener !== undefined) open.set(layer, opener);
  }
  return open;
}

// Reads a state once: which of the controls expected there show, and what shows that the map lacks.
async function readState(
  page: Page,
  role: string,
  way: Step[],
  items: Wanted[],
  before: Set<string | null>,
  told: number,
  { openers, last }: { openers: Map<string, string>; last: string | undefined },
  screens: Screen[],
  byId: Map<string, Mapped>,
  log: Log,
  patience: number,
) {
  const deadline = Date.now() + patience;
  let snapshot: Snapshot;
  let waiting = items;
  let open: Map<string, string>;
  for (;;) {
    snapshot = await look(page);
    open = openersOf(openers, before, snapshot.controls, last);
    // What the last step opened is looked in first: the page behind it may hold the same names.
    const opened = snapshot.controls.filter((control) => control.layer !== null && !before.has(control.layer));
    waiting = waiting.filter((item) => {
      const mapped = strict(item);
      let found = opened.length ? locate(mapped, opened) : undefined;
      if (!found?.matches.length) found = locate(mapped, snapshot.controls);
      const [first] = found.matches;
      const said = !first && item.control.kind === 'other' && snapshot.messages.some((message) => announces(item.control, message));
      // The page is read once it is quiet, and a message may have come and gone by then.
      const brief = !first && (snapshot.brief ?? []).slice(told).some((each) => called(item.control, each));
      const several = !first ? false : item.control.name === null && found.matches.length > 1;
      if (several) {
        item.result = { status: 'not shown', message: `ambiguous: ${found.matches.length} controls on screen could be it (${found.matches.slice(0, 4).map((match) => `"${match.name ?? ''}"`).join(', ')})`, onScreen: onScreenOf(snapshot.controls) };
        return true;
      }
      if (!first && !said && !brief) return true;
      item.result = { status: 'confirmed' };
      if (first) {
        log.layers.set(item.control.id, (log.layers.get(item.control.id) ?? new Set()).add(first.layer));
        const opener = first.layer === null ? undefined : open.get(first.layer);
        if (opener !== undefined) log.openers.set(item.control.id, (log.openers.get(item.control.id) ?? new Set()).add(opener));
        if (bare(item.control)) {
          log.dataNames.add(`${first.kind} ${first.name}`);
          log.places.add(placeOf(item.control.id, screenOf(screens, snapshot), first.locator));
        }
      }
      // The place of a message is that of the next one too.
      const message = item.control.kind === 'other' && snapshot.messages.some((each) => announces(item.control, each));
      if (first && !message && (item.control.name === null || item.control.pattern !== undefined) && !item.control.locator && first.locator) log.locators.set(item.control.id, first.locator);
      return false;
    });
    if (!waiting.length || Date.now() > deadline) break;
    await new Promise((resume) => setTimeout(resume, 100));
  }
  const lines = waiting.some((item) => item.control.kind === 'other') ? await page.evaluate(pageText) : [];
  for (const item of waiting) {
    if (item.result?.status === 'not shown') continue;
    const written = item.control.kind === 'other' && lines.some((line) => tells(item.control, line));
    const closest = closestTo(item.control, snapshot.controls);
    const wrongKind = item.control.name === null ? undefined : snapshot.controls.find((seen) => seen.kind !== item.control.kind && called({ ...item.control, kind: seen.kind }, seen));
    const elsewhere = !item.paths.some((path) => path === screenPath(snapshot.path) || matchesPath(path, snapshot.path));
    item.result = {
      status: 'not shown',
      message: wrongKind
        ? `it is on screen as a ${wrongKind.kind}, not a ${item.control.kind}`
        : written
          ? AS_TEXT
          : `not on screen at ${snapshot.path}${elsewhere && !LAYOUT.test(item.screen.id) ? ` (its screen is ${item.screen.path})` : ''}`,
      onScreen: onScreenOf(snapshot.controls),
      ...(closest ? { closest } : {}),
    };
  }
  noteExtras(role, way, snapshot, open, screens, byId, log);
}

// Each role that a control does not list is told by itself, with the way that showed it to that role.
const keyOfExtra = (item: NotInMap) => JSON.stringify([item.screen, item.kind, item.name, item.id, ...(item.id ? item.roles : [])]);

// Whether the map has, for every role that saw it, what was missing.
const inMap = (item: NotInMap, byId: Map<string, Mapped>, log: Log) => {
  const here = [...byId.values()].filter(({ control, screen }) => screen.id === item.screen || LAYOUT.test(screen.id) || control.alsoOn?.includes(item.screen));
  const stands = (control: Control) =>
    control.name === null && control.pattern === undefined
      ? control.kind === item.kind && !item.name
      : called(control, { kind: item.kind as Seen['kind'], name: item.name }) && (!bare(control) || log.dataNames.has(`${item.kind} ${item.name}`));
  return item.roles.every((role) => here.some(({ control }) => control.roles.includes(role) && stands(control)));
};

// What each state showed, and where the controls of the map were found: what of it the map lacks is
// only known once every way has been walked.
interface Log {
  sightings: { item: NotInMap; layer: string | null; opener: string | undefined; told: string[]; places: string[]; claimers: Control[] }[];
  // The layers each control was found in, and the controls that had opened them.
  layers: Map<string, Set<string | null>>;
  openers: Map<string, Set<string>>;
  // What was found for a pattern that is nothing but data, and where on which screen.
  dataNames: Set<string>;
  places: Set<string>;
  // Where each control was found that the map tells by a pattern or by nothing.
  locators: Map<string, string>;
  // The controls that an earlier run confirmed and this one did not walk.
  kept: Set<string>;
}

// Where on a screen something is. What is drawn beside the main content, such as a notice, changes how
// the way down to it is written, so the place is told from there. A part that is the first of its kind
// gets its number only once another is drawn beside it, so that number says nothing either.
const placeOf = (id: string, screen: string, locator: string) => {
  const steps = locator.replaceAll(':nth-of-type(1)', '').split(' > ');
  const from = Math.max(0, steps.lastIndexOf('main'));
  return JSON.stringify([id, screen, steps.slice(from).join(' > ')]);
};

// Whether an address of the map is that of what is on screen.
const fitting = (screens: Screen[], { path: shown }: Snapshot) => {
  const route = screenPath(shown);
  // An address of its own beats one that only fits a pattern: /users/new is not a user.
  const exact = screens.some((screen) => screen.path === route);
  return (path: string) => path === route || (!exact && matchesPath(path, shown));
};

// The screen on show, by its id, or by its address where the map has none for it.
const screenOf = (screens: Screen[], snapshot: Snapshot) => {
  const fits = fitting(screens, snapshot);
  return screens.find((screen) => !LAYOUT.test(screen.id) && fits(screen.path))?.id ?? screenPath(snapshot.path);
};

function noteExtras(role: string, way: Step[], snapshot: Snapshot, openers: Map<string, string>, screens: Screen[], byId: Map<string, Mapped>, log: Log) {
  const fits = fitting(screens, snapshot);
  const here = screenOf(screens, snapshot);
  // The controls of this screen and of the layout, which may stand for what is on it.
  const listed = [...byId.values()].filter(({ control, screen, paths }) => LAYOUT.test(screen.id) || control.guide || paths.some(fits));
  const claims = (seen: Seen) =>
    listed
      .map(({ control }) => control)
      .filter((control) =>
        control.guide && seen.guide === control.id
          ? true
          : control.name !== null || control.pattern !== undefined
            ? called(control, seen)
            : seen.kind === control.kind && !seen.name,
      );
  // Rows that repeat one control are one.
  const groups = Map.groupBy(snapshot.controls.filter((seen) => !seen.message), (seen) => seen.group ?? `${seen.kind} ${seen.name ?? seen.locator}`);
  for (const members of groups.values()) {
    const first = members[0]!;
    // A heading that a library gives an empty click handler is none.
    if (/(^|> )h[1-6](:nth-of-type\(\d+\))?$/.test(first.locator)) continue;
    // What only holds controls, such as a column heading, is none.
    if (first.kind === 'other' && !first.name) continue;
    const item: NotInMap = { screen: here, kind: first.kind, name: first.name, roles: [role], way: way.map(stepWords), ...(members.every((seen) => seen.listens) ? { listens: true as const } : {}) };
    log.sightings.push({
      item,
      layer: first.layer,
      opener: first.layer === null ? undefined : openers.get(first.layer),
      told: members.map((seen) => `${seen.kind} ${seen.name}`),
      places: members.map((seen) => seen.locator),
      claimers: [...new Set(members.flatMap(claims))],
    });
  }
}

// A control of the map stands for what is on screen where it was found in such a layer, known by its
// name or by what opened it, or was found nowhere; a pattern that is nothing but data, only for what
// it was found to be, what is repeated with that and what is at its place on the same screen. What that
// was is not known of one that was not walked, and an earlier run has told what it does not stand for.
function extrasOf(log: Log): NotInMap[] {
  const extras = new Map<string, NotInMap>();
  for (const { item, layer, opener, told, places, claimers } of log.sightings) {
    const claimed = claimers.filter((control) => {
      const { id } = control;
      const inLayer = (log.layers.get(id)?.has(layer) ?? true) || (opener !== undefined && log.openers.get(id)?.has(opener));
      const known = () => told.some((one) => log.dataNames.has(one)) || places.some((place) => log.places.has(placeOf(id, item.screen, place)));
      return inLayer && (!bare(control) || log.kept.has(id) || known());
    });
    const role = item.roles[0]!;
    if (claimed.some((control) => control.roles.includes(role))) continue;
    const found = claimed[0] ? { ...item, id: claimed[0].id, roles: [role] } : item;
    const key = keyOfExtra(found);
    const known = extras.get(key);
    if (!known) extras.set(key, { ...found, roles: [role] });
    else {
      if (!known.roles.includes(role)) known.roles.push(role);
      if (found.way.length < known.way.length) known.way = found.way;
    }
  }
  return [...extras.values()];
}

const stepWords = (step: Step): string => {
  const row = 'row' in step && step.row !== undefined ? ` in the row of "${step.row}"` : '';
  if ('goto' in step) return `goto ${step.goto}`;
  if ('click' in step) return `click ${step.click}${row}`;
  if ('fill' in step) return `fill ${step.fill} "${step.example}"${row}`;
  if ('select' in step) return `select "${step.option}" in ${step.select}${row}`;
  return `wait for ${step.waitFor}${row}`;
};

// Sets "origin" to "confirmed" for what every role listed was shown, and changes nothing else than
// that, and the locator of what has no name to be found by.
async function confirm(screens: Screen[], controls: Walk['controls'], confirmed: Set<string>) {
  for (const screen of screens) {
    const source = sources.get(screen);
    if (!source) continue;
    let text = await readFile(source.file, 'utf8');
    const lines = text.split('\n');
    const offsetOf = (line: number, column: number) => lines.slice(0, line - 1).reduce((sum, each) => sum + each.length + 1, 0) + column - 1;
    const edits: { at: number; length: number; put: string }[] = [];
    screen.controls.forEach((control, index) => {
      if (!confirmed.has(control.id)) return;
      const { line, column } = positionAt(source.root, ['controls', index, 'origin']);
      const found = /"(inferred|observed|confirmed)"/g;
      found.lastIndex = offsetOf(line, column);
      const value = found.exec(text);
      if (!value) return;
      const { locator } = controls[control.id]!;
      const put = `"confirmed"${locator && !control.locator ? `, "locator": ${JSON.stringify(locator)}` : ''}`;
      if (put !== value[0]) edits.push({ at: value.index, length: value[0].length, put });
    });
    for (const edit of edits.sort((a, b) => b.at - a.at)) text = text.slice(0, edit.at) + edit.put + text.slice(edit.at + edit.length);
    if (edits.length) await writeFile(source.file, text);
  }
}

// What the source has and the map does not, as "report" tells it. Certain is what has a fixed name in
// a file that is used and under no condition. What notes.json explains as unreached is left out, and
// "unclear" counts why some of the rest may well be there.
async function missingFromMap(project: Project, screens: Screen[], notes: Notes | undefined): Promise<{ source: Walk['source']; unclear: Unclear }> {
  const unclear = { unnamed: 0, shared: 0 };
  if (!project.source.length) return { source: { certain: [], possible: [], unread: [] }, unclear };
  const scanned = await scan(project);
  const seen: ExploreResult = {
    version: '1',
    baseUrl: project.baseUrl,
    screens: screens.map(({ id, path, title }) => ({ id, path, title })),
    controls: screens.flatMap((screen) =>
      screen.controls.map(({ id, kind, name, pattern, aliases, roles }) => ({
        id,
        screen: screen.id,
        layer: null,
        kind,
        name: name ?? pattern ?? null,
        samples: [name ?? pattern ?? '', ...(aliases ?? [])].filter(Boolean),
        roles,
        disabled: false,
      })),
    ),
    blocked: [],
    actions: 0,
    limit: { hit: null, queued: [] },
    failures: [],
  };
  const { unreached, uncertain } = report(project, scanned, seen, notes).coverage;
  const certain: string[] = [];
  const possible: string[] = [];
  const named = new Set(screens.flatMap((screen) => screen.controls.flatMap((control) => [control.name, ...(control.aliases ?? [])].flatMap((name) => (name ? [normalise(name)] : [])))));
  for (const item of unreached.filter((each) => each.note === undefined)) {
    const control = scanned.controls.find((each) => each.file === item.file && each.line === item.line && each.kind === item.kind && each.name === item.name);
    const said = `${item.file}:${item.line} ${item.kind} ${item.name !== null ? `"${item.name}"` : (item.nameExpression ?? '(no fixed name)')}`;
    if (item.name === null) unclear.unnamed++;
    if (item.name !== null && named.has(normalise(item.name))) {
      unclear.shared++;
      possible.push(`${said} (the map has this name in another place)`);
    } else if (item.name !== null && control?.reachable && !control.conditions.length) certain.push(said);
    else possible.push(`${said}${control && !control.reachable ? ' (never imported)' : control?.conditions[0] ? ` (only if ${control.conditions[0]})` : ''}`);
  }
  for (const item of uncertain) {
    if (item.side !== 'code' || item.name === null || notes?.unreached.some((note) => explains(note, item))) continue;
    if (named.has(normalise(item.name))) unclear.shared++;
    possible.push(`${item.file}:${item.line} ${item.kind} "${item.name}" (${item.reason})`);
  }
  return { source: { certain, possible, unread: scanned.unreadable.map((item) => item.file).sort() }, unclear };
}

interface Unclear {
  // Those with no fixed name, and those with the name of a control of the map.
  unnamed: number;
  shared: number;
}

const whyUnclear = ({ unnamed, shared }: Unclear) =>
  unnamed + shared
    ? `, of which ${unnamed} ${unnamed === 1 ? 'has' : 'have'} no fixed name and ${shared} ${shared === 1 ? 'shares' : 'share'} a name with a control of the map; this alone does not mean that they are missing`
    : '';

const listed = (items: string[], most = 8) => `${items.slice(0, most).join(', ')}${items.length > most ? ` (+${items.length - most})` : ''}`;

// Short, and grouped by cause: many controls behind one failed step are one problem.
function summarise(wanted: Wanted[], extras: NotInMap[], source: Walk['source'], unclear: Unclear, count: number, kept: number, byId: Map<string, Mapped>): string[] {
  const failures = wanted.filter((item) => item.result!.status !== 'confirmed');
  const wrong = new Set(failures.map((item) => item.control.id));
  const lines = [`Walked ${count} controls: ${count - wrong.size} confirmed, ${wrong.size} not.${kept ? ` ${kept} confirmed before and unchanged (--all walks them too).` : ''}`];
  const causes = Map.groupBy(failures, (item) => {
    const { status, step, message } = item.result!;
    return status === 'way failed'
      ? JSON.stringify([status, idOf(item.way.slice(0, step)), message])
      : JSON.stringify([status, idOf(item.way), message?.startsWith('not on screen') ? '' : message]);
  });
  const ordered = [...causes.values()].sort((a, b) => b.length - a.length);
  for (const [number, items] of ordered.entries()) {
    const [first] = items;
    const { status, step, message, onScreen } = first!.result!;
    const ids = [...new Set(items.map((item) => item.control.id))];
    const roles = [...new Set(items.map((item) => item.role))].join(', ');
    const way = (status === 'way failed' ? first!.way.slice(0, step) : first!.way).map(stepWords).join(' > ');
    lines.push('', `${number + 1}. ${status === 'way failed' ? `Way fails at step ${step}: ${message}` : (message!.startsWith('not on screen') ? 'Not shown' : message!)} [${roles}]`, `   way: ${way}`);
    lines.push(`   controls: ${ids.map((id) => `${id}${byId.get(id)!.control.name !== null ? ` "${byId.get(id)!.control.name}"` : ''}`).slice(0, 8).join(', ')}${ids.length > 8 ? ` (+${ids.length - 8})` : ''}`);
    const closest = [...new Set(items.flatMap((item) => (item.result!.closest ? [`${item.control.id} -> ${item.result!.closest}`] : [])))];
    if (closest.length) lines.push(`   closest on screen: ${listed(closest, 5)}`);
    const fits = [...new Set(wanted.filter((item) => ids.includes(item.control.id) && item.result!.status === 'confirmed').map((item) => item.role))];
    if (fits.length) {
      lines.push(`   confirmed for ${fits.join(', ')}: this way fits only some of the roles. Take the others out of "roles" or, where they have a way of their own, list the control once more under another id, with those roles and that way.`);
    }
    if (onScreen?.length) lines.push(`   on screen: ${listed(onScreen, 15)}`);
  }
  const missing = extras.filter((item) => !item.id && !item.listens);
  const listening = extras.filter((item) => !item.id && item.listens).length;
  if (missing.length) {
    lines.push('', `On screen and not in the map (${missing.length}):`);
    for (const [screen, items] of Map.groupBy(missing, (item) => item.screen)) {
      const ways = Map.groupBy(items, (item) => item.way.join(' > '));
      for (const [way, those] of ways) lines.push(`- ${screen}: ${listed(those.map((item) => `${item.kind} ${item.name ? `"${item.name}"` : '(no name)'}`), 12)} — ${way}`);
    }
  }
  if (listening) lines.push('', `${listening} more take clicks but do not look like controls, such as the headings and tags of a component library (see "listens" in walk.json).`);
  // A control on many screens is one, and is told with the shortest way for each role.
  const unlisted = Map.groupBy(extras.filter((item) => item.id && !item.listens), (item) => `${item.id} to ${item.roles.join(', ')}`);
  if (unlisted.size) {
    const said = [...unlisted].map(([start, items]) => `- ${start} — ${items.map((item) => item.way).sort((a, b) => a.length - b.length)[0]!.join(' > ')}`);
    lines.push(
      '',
      `Shown to a role that the control does not list (${said.length}):`,
      ...said.slice(0, 20),
      ...(said.length > 20 ? [`(+${said.length - 20})`] : []),
      'A control has one way. Add the role to its "roles" if that way works for it too; if not, list the control once more under another id, with that role and the way given here.',
    );
  }
  if (source.certain.length) lines.push('', `In the source and not in the map, certain (${source.certain.length}):`, ...source.certain.slice(0, 30).map((each) => `- ${each}`));
  if (source.possible.length) lines.push('', `In the source and not in the map, to be checked: ${source.possible.length}${whyUnclear(unclear)} (see walk.json).`);
  const { unread } = source;
  if (unread.length) lines.push('', `Not compared with the map: ${unread.length} source file${unread.length === 1 ? '' : 's'} that uiatlas cannot read, so check by hand that the map has their controls: ${listed(unread)}`);
  if (failures.length || missing.length) {
    lines.push(
      '',
      'What to do: fix the screen files from what was on screen (the name, the kind, the roles or the steps of "reach"), add what is missing, and walk again; only what is not confirmed or has changed is walked.',
    );
  }
  return lines;
}
