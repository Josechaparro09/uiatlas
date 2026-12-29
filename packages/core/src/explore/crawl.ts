// Breadth-first exploration for one role: every new control is tried once, by the shortest path to it.
import type { Exchange } from './exchange.ts';
import { asShown } from './literals.ts';
import { UserError } from '../config.ts';
import { guideOf, guideProblems, keyOf, routeOf } from './identity.ts';
import { shaper, type Paths } from './paths.ts';
import type { Gate } from './gate.ts';
import type { LivePages } from './live.ts';
import type { Seen } from './in-page.ts';
import { isField, replay, type Action, type Replay, type Snapshot } from './session.ts';
import { isSearch, NO_MATCH, valueFor } from './values.ts';

export interface Path {
  route: string;
  steps: Action[];
  // Moves from the route: completing a form is one move however many fields it takes.
  depth: number;
  // A form sent once more, which is worth less than what was never tried.
  again?: boolean;
  // Another try at the forms on this path, with other values.
  variant?: number;
  // What such a try is after: it is not made once all of it was seen.
  seeks?: string[];
  // What was really done when this way was found on a page that had been gone on with.
  trace?: Action[] | undefined;
}

export interface Sighting {
  key: string;
  control: Seen;
  screen: string;
  names: Set<string>;
  // What else it is called.
  aliases: Set<string>;
  // Every screen it was seen on, and every name of the dialog or menu it sat in.
  screens: Set<string>;
  enabled: boolean;
  reach: Path;
  // No way to it was found to hold when walked in a clean page.
  unheld?: boolean;
}

export interface Crawl {
  sightings: Map<string, Sighting>;
  // Screen path -> title.
  screens: Map<string, string>;
  // Screen path with an ":id" -> the address of the first record seen there.
  examples: Map<string, string>;
  actions: number;
  limit: 'actions' | 'depth' | 'seconds' | null;
  queued: Path[];
  failures: { path: Path; error: string }[];
  warnings: Set<string>;
  // Forms that took none of the values tried, and those that did take some.
  rejected: Map<string, { screen: string; button: string; error: string; signIn?: boolean; checks?: string }>;
  accepted: Set<string>;
  // Routes that send this role elsewhere.
  redirected: Set<string>;
  // The path to each form that took no values, up to where it was completed.
  rejectedAt: Map<string, { screen: string; path: Path }>;
}

// Rows of one list that are opened besides the first, one for each state they show: a few, or more
// where the source says what the states are.
const MAX_STATES = 3;
const MAX_STATE_ROWS = 10;
// How often in a row a button of a popup with nothing to fill is pressed.
const MAX_PRESSES = 3;

const MAX_OPTIONS = 8;
// Replays started and not yet read, at most.
const MAX_AHEAD = 40;

export interface CrawlOptions {
  deadline: number;
  concurrency: number;
  gate: Gate;
  // Which screen an address shows, shared so that every role names them alike.
  paths?: Paths;
  // Given a way to read how far the run has got.
  track?: (read: () => { actions: number; queued: number }) => void;
  // The texts the source uses as values.
  literals?: Set<string>;
  // Where the roles tell each other which records to open.
  exchange?: Exchange;
  // Whether some role starts signed out.
  hasVisitor?: boolean;
  // Pages that are kept and gone on with, instead of a fresh one for each path.
  live?: LivePages;
  // Asked once, when nothing is left to try, for paths worth another look.
  probe?: (found: Crawl) => Promise<Path[]>;
}

// How deep a path may be and still be tried at once by a kept page.
const NEAR = 4;
// Paths found depth first are not the shortest, so they may be longer.
const LONGER = 4;

export async function crawl(run: Replay, options: CrawlOptions): Promise<Crawl> {
  const { limits, routes, baseUrl } = run.project;
  const result: Crawl = { sightings: new Map(), screens: new Map(), examples: new Map(), actions: 0, limit: null, queued: [], failures: [], warnings: new Set(), rejected: new Map(), accepted: new Set(), redirected: new Set(), rejectedAt: new Map() };
  const visited = new Set<string>();
  const queue: Path[] = [];
  let deepest: Path[] = [];
  // Custom lists whose choices were already planned.
  const opened = new Set<string>();
  // Forms already planned: the button and the fields it had.
  const completed = new Set<string>();
  // The fields each button that sends was first seen with.
  const asked = new Map<string, string>();
  // For each repeated control, the states its rows were seen in, and the rows that are still to be
  // opened because they show one that was not.
  const states = new Map<string, States>();
  // The rows this role has seen of each repeated control, by their text, and the way to each.
  const mine = new Map<string, Map<string, Path>>();
  // The rows this role has opened, or set to be opened.
  const handled = new Set<string>();
  // The records whose tabs were opened.
  const tabbed = new Set<string>();
  const literals = options.literals ?? new Set<string>();
  const exchange = options.exchange;
  const budget = options.deadline - Date.now();
  // The buttons a form was already completed with.
  const sentBy = new Set<string>();

  const paths = options.paths ?? shaper([], routes);
  const shape = (path: string) => paths.shape(path);
  run = { ...run, shape };
  const visit = (route: string) => {
    // One record stands for all the others of its kind.
    const screen = shape(route);
    const key = screen.includes(':id') && !routes.includes(route) ? screen : route;
    if (visited.has(key) || visited.has(route)) return;
    visited.add(key).add(route);
    queue.push({ route, steps: [], depth: 0 });
  };
  routes.forEach(visit);
  options.track?.(() => ({ actions: result.actions, queued: queue.length }));

  // "chosen" is the field whose value the last move of the path picked.
  function register(path: Path, snapshot: Snapshot, chosen?: Action) {
    // Another role shows what lies past signing out, where there is one that starts signed out.
    if (snapshot.signedOut && options.hasVisitor) return;
    // A route that sends this role elsewhere leads to a screen visited by its own route.
    const landed = shape(snapshot.path);
    if (!path.steps.length && landed !== shape(path.route) && routes.some((route) => shape(route) === landed)) {
      result.redirected.add(path.route);
      return;
    }
    const lists = Map.groupBy(snapshot.controls.filter((control) => control.row && control.group && control.href), (control) => control.group!);
    for (const links of lists.values()) {
      paths.learn(snapshot.path, links.map((link) => routeOf(link.href!)));
    }
    const screen = shape(snapshot.path);
    if (!result.screens.has(screen)) {
      result.screens.set(screen, snapshot.title || screen);
      if (screen.includes(':id')) result.examples.set(screen, snapshot.path);
    }

    for (const warning of guideProblems(screen, snapshot.controls)) result.warnings.add(warning);

    const messages = snapshot.messages.map(({ name, guide }): Seen => ({
      index: -1,
      kind: 'other',
      name,
      disabled: false,
      message: true,
      layer: null,
      group: null,
      row: null,
      wording: '',
      worded: false,
      usual: null,
      form: null,
      inputType: null,
      options: null,
      href: null,
      locator: '[role=status]',
      anchor: null,
      guide,
      filled: false,
      required: false,
      submits: false,
      min: '',
      max: '',
      hidden: false,
      area: null,
      account: false,
      listbox: false,
    }));
    // A status element already on the page is the same control as its message.
    const present = new Set(snapshot.controls.map((control) => control.key));
    const transient = messages.map((message) => ({ ...message, key: keyOf(snapshot.path, message, undefined, shape) })).filter((message) => !present.has(message.key));

    // Choices that a click on a combobox just showed are values of that combobox.
    const last = path.steps.at(-1);
    const opener = last?.type === 'click' ? result.sightings.get(last.key) : undefined;
    const choices = opener?.control.kind === 'combobox' ? snapshot.lists.flatMap((list) => list.options) : [];
    if (choices.length) chooseFrom(path, opener!.key, choices);

    for (const [key, same] of Map.groupBy(snapshot.controls, (control) => control.key)) {
      if (!same.every((control) => control.row)) continue;
      let seen = mine.get(key);
      if (!seen) mine.set(key, (seen = new Map()));
      for (const control of same) if (!control.disabled && !seen.has(control.row!.text)) seen.set(control.row!.text, path);
      const tab = snapshot.tab ?? '';
      const usable = same.find((control) => !control.disabled);
      let known = states.get(key);
      let newTab = false;
      if (!known) {
        if (same.length < 2) continue;
        states.set(key, (known = { screen: snapshot.path, tabs: new Set([tab]), columns: new Set(), seen: new Set(), opened: 0, rows: [] }));
        // The first row is the one the control is tried on.
        if (usable) opens(key, ownText(usable, same));
        for (const row of alikeRecords(same, literals)) known.rows.push({ path, row });
      } else if (tab && !known.tabs.has(tab)) {
        known.tabs.add(tab);
        newTab = true;
      }
      // Rows that only show up after a tab, a filter or a choice may be in states not seen before.
      const found = otherStates(same, known, literals);
      // A tab is a state of its own, whatever its rows say.
      if (newTab && !found.length && usable) found.push(ownText(usable, same));
      for (const row of found) known.rows.push({ path, row });
      for (const { row } of known.rows) opens(key, row);
      openStates(known);
    }

    const added: (Seen & { key: string })[] = [];
    for (const control of [...snapshot.controls, ...transient]) {
      if (choices.length && control.listbox) continue;
      let sighting = result.sightings.get(control.key);
      if (!sighting) {
        sighting = { key: control.key, control, screen, names: new Set(), aliases: new Set(), screens: new Set(), enabled: false, reach: path };
        result.sightings.set(control.key, sighting);
        added.push(control);
      } else {
        if (!control.disabled && !sighting.enabled) added.push(control);
        // Paths that go on from where a page is are not found shortest first.
        if (options.live && path.steps.length < sighting.reach.steps.length) sighting.reach = path;
      }
      sighting.screens.add(screen);
      if (control.name) sighting.names.add(control.name);
      if (control.spoken) sighting.aliases.add(control.spoken);
      sighting.enabled ||= !control.disabled;
    }
    // A form is completed by what sends it; a long list elsewhere would not be tried at all.
    const sent = (form: string | null) => form !== null && snapshot.controls.some((button) => button.kind === 'button' && button.submits && button.form === form);
    for (const control of added) plan(path, control, sent(control.form));
    // An open list may cover the button. The form was planned before it was opened.
    if (!choices.length) planForms(path, snapshot, chosen);
  }

  // A button that sends fields still to be filled gets them filled and is pressed, as one move. The
  // same button with other fields, as in the next step of a wizard, is another form.
  // A choice may only matter later, such as in the next step: the form is then completed with it too.
  function planForms(path: Path, snapshot: Snapshot, chosen?: Action) {
    for (const button of snapshot.controls) {
      if (button.kind === 'button' && button.submits && !asked.has(button.key)) asked.set(button.key, fieldsBy(snapshot, button));
    }
    pressAgain(path, snapshot);
    for (const button of snapshot.controls) {
      if (button.kind !== 'button' || button.form === null || !button.submits) continue;
      const fields = snapshot.controls.filter((field) => field.form === button.form && isField(field) && !field.disabled);
      const picked = chosen && fields.some((field) => field.key === chosen.key) ? chosen : undefined;
      if (!fields.length || (!picked && !button.disabled && fields.every((field) => field.filled))) continue;
      // Two steps of a wizard may ask the same under the same button. Where what was filled before the
      // press is empty again, it is another form, a few times over.
      const emptied =
        path.steps.at(-1)?.key === button.key &&
        fields.every((field) => !field.filled) &&
        fields.some((field) => path.steps.some((step) => step.key === field.key));
      const presses = emptied ? Math.min(3, path.steps.filter((step) => step.key === button.key).length) : 0;
      const signature = JSON.stringify([button.key, ...new Set(fields.map((field) => field.key).sort()), picked?.key, picked?.value, presses, path.variant]);
      if (completed.has(signature)) continue;
      completed.add(signature);
      const again = sentBy.has(button.key) || Boolean(path.variant);
      sentBy.add(button.key);
      enqueue({ ...further(path, { type: 'complete', key: button.key }), ...(again ? { again } : {}) });
    }
  }

  const fieldsBy = (snapshot: Snapshot, button: Seen) =>
    JSON.stringify(snapshot.controls.filter((field) => field.form === button.form && isField(field)).map((field) => field.key).sort());

  // The same button on a state with nothing left to fill, such as the review step of a wizard or one
  // that came filled in, takes it further and is pressed once more.
  function pressAgain(path: Path, snapshot: Snapshot) {
    const last = path.steps.at(-1);
    if (!last || (last.type !== 'click' && last.type !== 'complete')) return;
    const button = snapshot.controls.find((control) => control.key === last.key);
    if (!button || button.kind !== 'button' || button.disabled || !button.submits) return;
    // Outside a form, only one that was seen to send fields, as on the step before.
    if (button.form === null && !result.sightings.get(button.key)?.control.form) return;
    if (snapshot.controls.some((field) => field.form === button.form && isField(field) && !field.disabled && !field.filled)) return;
    // Steps with nothing to fill may look alike: each press of the button is then another one.
    const blank = !snapshot.controls.some((field) => field.form === button.form && isField(field));
    // A form that is still the one the button was first seen with has not moved on.
    if (!blank && asked.get(button.key) === fieldsBy(snapshot, button)) return;
    const presses = blank ? Math.min(4, path.steps.filter((step) => step.key === button.key).length) : 0;
    // What turns the pages of a popup, as a calendar does, has shown its kind after a few presses.
    const recent = path.steps.slice(-MAX_PRESSES);
    if (button.layer !== null && blank && recent.length === MAX_PRESSES && recent.every((step) => step.type === 'click' && step.key === button.key)) return;
    const signature = JSON.stringify([button.key, 'again', ...snapshot.controls.map((control) => control.key).sort(), presses, path.variant]);
    if (completed.has(signature)) return;
    completed.add(signature);
    enqueue({ ...further(path, { type: 'click', key: button.key }), again: true });
  }

  // One move on from a path, in the same try.
  const further = ({ route, steps, depth, variant, seeks }: Path, next: Action): Path => ({
    route,
    steps: [...steps, next],
    depth: depth + 1,
    ...(variant ? { variant, ...(seeks ? { seeks } : {}) } : {}),
  });

  const enqueue = (path: Path) => (path.depth > limits.depth + (options.live ? LONGER : 0) ? deepest : queue).push(path);

  // The same rule as for a native select: a short list is tried choice by choice.
  function chooseFrom(path: Path, key: string, choices: { label: string; selected: boolean }[]) {
    if (opened.has(key)) return;
    opened.add(key);
    // Of a long list, the first choice shows what choosing brings up.
    for (const { label, selected } of choices.length > MAX_OPTIONS ? choices.filter((choice) => !choice.selected).slice(0, 1) : choices) {
      if (!selected) enqueue({ ...path, steps: [...path.steps.slice(0, -1), { type: 'select', key, value: label }] });
    }
  }

  function plan(path: Path, control: Seen & { key: string }, sent: boolean) {
    if (control.message || control.disabled) return;
    const at = { kind: control.kind, locator: control.locator };
    const step = (type: Action['type'], value?: string): Action => ({ type, key: control.key, at, ...(value === undefined ? {} : { value }) });
    const then = (next: Action) => enqueue({ route: path.route, steps: [...path.steps, next], depth: path.depth + 1 });

    if (control.href) {
      const target = new URL(control.href);
      if (target.origin !== new URL(baseUrl).origin) return;
      visit(routeOf(target));
    }
    if (control.options) {
      const choices = control.options.filter((option) => !option.selected);
      const real = choices.filter((option) => !option.empty);
      // A long list in a form is given a value when the form is completed.
      const tried = control.options.length <= MAX_OPTIONS ? real : sent ? [] : real.slice(0, 1);
      for (const option of tried) then(step('select', option.label));
    } else if (control.kind === 'textbox' || control.kind === 'date') {
      // Fields of a form are filled together with the button that sends it.
      if (isSearch(control)) {
        then(step('fill', valueFor(control)));
        then(step('fill', NO_MATCH));
      }
      else if (!control.form) then(step('fill', valueFor(control)));
      // A plain box may open something when clicked, such as a calendar.
      if (!isSearch(control) && /^(text|date)$/.test(control.inputType ?? '')) then(step('click'));
    } else then(step('click'));
  }

  async function attempt(path: Path): Promise<{ path: Path; snapshot?: Snapshot; error?: string }> {
    try {
      return {
        path,
        snapshot: await options.gate((beforeWrite) =>
          options.live ? options.live.replay(path, beforeWrite) : replay({ ...run, beforeWrite, variant: path.variant }, path.route, path.steps),
        ),
      };
    } catch (error) {
      if (error instanceof UserError) throw error;
      return { path, error: (error as Error).message.split('\n')[0]! };
    }
  }

  function openStates(known: States) {
    if (!known.click) return;
    for (const { path, row } of known.rows) {
      enqueue({ route: path.route, steps: [...path.steps, { ...known.click, row }], depth: path.depth + 1 });
    }
    known.rows = [];
  }

  function opens(key: string, row: string) {
    handled.add(JSON.stringify([key, row]));
    exchange?.publish(key, row);
  }

  // What another role opened is opened by this one too, where it has seen the same row.
  function takeUp() {
    for (const { key, row } of exchange?.items ?? []) {
      const item = JSON.stringify([key, row]);
      const click = states.get(key)?.click;
      if (handled.has(item) || !click) continue;
      const here = [...(mine.get(key) ?? [])].find(([text]) => text.includes(row));
      if (!here) continue;
      handled.add(item);
      const [, path] = here;
      enqueue({ route: path.route, steps: [...path.steps, { ...click, row }], depth: path.depth + 1 });
    }
  }

  // The screen of a record in another state is looked through tab by tab: what its state allows may
  // sit behind one, and the tab was tried on the first record only.
  function tabsOf(path: Path, snapshot: Snapshot) {
    const last = path.steps.at(-1);
    // Only where the row itself led to the record: a row of a list on a detail screen does not.
    if (last?.type !== 'click' || last.row === undefined || !last.like || last.like.layer !== null) return;
    if (!shape(last.like.path).includes(':id') || tabbed.has(snapshot.address ?? snapshot.path)) return;
    tabbed.add(snapshot.address ?? snapshot.path);
    for (const tab of snapshot.controls) {
      if (!tab.tab || tab.disabled) continue;
      enqueue({ ...further(path, { type: 'click', key: tab.key, at: { kind: tab.kind, locator: tab.locator } }), again: true });
    }
  }

  // A click on one row that opened something is tried on a row of each other state too.
  function otherRecords(path: Path, snapshot: Snapshot) {
    const last = path.steps.at(-1);
    if (last?.type !== 'click' || last.row !== undefined) return;
    const known = states.get(last.key);
    if (!known || known.click) return;
    const opener = result.sightings.get(last.key)!;
    const layer = snapshot.controls.find((control) => control.layer !== null && control.layer !== opener.control.layer)?.layer ?? null;
    if (layer === null && snapshot.path === known.screen) return;
    known.click = { ...last, like: { path: snapshot.path, layer } };
    openStates(known);
  }

  // Replays are started as soon as a page is free, so that a long one does not hold the rest back,
  // and read in the order they were started, so that a run finds the same however long each took.
  interface Replayed {
    done: boolean;
    result: Promise<Awaited<ReturnType<typeof attempt>>>;
  }
  const pending: Replayed[] = [];
  let running = 0;
  let finished = () => {};
  function start(path: Path) {
    running++;
    const replayed: Replayed = { done: false, result: attempt(path) };
    pending.push(replayed);
    const free = () => {
      replayed.done = true;
      running--;
      finished();
    };
    void replayed.result.then(free, free);
  }

  let probed = false;
  for (;;) {
    takeUp();
    if (!queue.length && !pending.length && exchange) {
      const told = exchange.items.length;
      // Nothing left of its own: another role may still find a record.
      if (!probed && (await exchange.more(told))) continue;
    }
    if (!queue.length && !pending.length) {
      if (!options.probe || probed) break;
      probed = true;
      queue.push(...(await options.probe(result)));
      if (!queue.length) break;
    }
    const out = Date.now() > options.deadline ? 'seconds' : result.actions >= limits.actions ? 'actions' : null;
    if (out && queue.length && !pending.length) {
      result.limit = out;
      break;
    }
    // Visiting a route is not an action; everything else counts.
    // With a limit near, what shows something new goes before what repeats a form.
    if (result.actions > 0.7 * limits.actions || Date.now() > options.deadline - 0.3 * budget) queue.sort(byValue);
    while (!out && queue.length && running < options.concurrency && pending.length < MAX_AHEAD) {
      const at = options.live?.choose(queue) ?? 0;
      if (queue[at]!.seeks?.every((key) => result.sightings.has(key))) {
        queue.splice(at, 1);
        continue;
      }
      if (queue[at]!.steps.length) {
        if (result.actions >= limits.actions) break;
        result.actions++;
      }
      start(queue.splice(at, 1)[0]!);
    }
    // A kept page goes on with what the last path showed, so that is read as soon as it is there.
    const ready = options.live ? Math.max(0, pending.findIndex((each) => each.done)) : 0;
    const next = pending[ready];
    if (!next) continue;
    if (!next.done) {
      await new Promise<void>((resume) => (finished = resume));
      continue;
    }
    pending.splice(ready, 1);
    // Depth first where pages are kept: what a path opened is tried before anything else, by a page
    // that still shows it.
    const waiting = queue.length;
    const { path, snapshot, error } = await next.result;
    if (snapshot) {
      const steps = snapshot.taken!;
      for (const state of snapshot.states!) register({ ...path, steps: state.path ?? steps.slice(0, state.steps), trace: state.snapshot.trace }, state.snapshot);
      const last = path.steps.at(-1);
      const choice = last && last.type !== 'complete' && (last.type === 'select' || last.type === 'click') ? last : undefined;
      register({ ...path, steps, trace: snapshot.trace }, snapshot, choice);
      otherRecords({ ...path, steps }, snapshot);
      tabsOf({ ...path, steps }, snapshot);
      const completes = path.steps.filter((step) => step.type === 'complete');
      for (const [index, { key, asked, rejected }] of snapshot.forms!.entries()) {
        const form = JSON.stringify([key, path.route, asked]);
        if (!rejected) {
          result.accepted.add(form);
          continue;
        }
        const screen = result.sightings.get(key)?.screen ?? path.route;
        const action = completes.filter((step) => step.key === key).at(-1) ?? completes[index];
        result.rejected.set(form, { screen, ...rejected });
        result.rejectedAt.set(form, { screen, path: { ...path, steps: path.steps.slice(0, action ? path.steps.indexOf(action) : path.steps.length) } });
      }
    } else result.failures.push({ path, error: error! });
    if (options.live && queue.length > waiting) {
      // Only near the top: a long chain would reach the limit of depth with what is a step or two away.
      const added = queue.splice(waiting);
      queue.unshift(...added.filter((path) => path.depth <= NEAR));
      queue.push(...added.filter((path) => path.depth > NEAR));
    }
  }
  if (!result.limit && deepest.length) result.limit = 'depth';
  exchange?.leave();
  result.queued = [...queue, ...deepest].sort(byValue);
  return result;
}

// How much a path left to try is worth: a screen or the record of a state first, a form sent once
// more last.
export function byValue(a: Path, b: Path): number {
  const value = ({ steps, again }: Path) => {
    const last = steps.at(-1);
    if (!last || (last.type !== 'complete' && last.row !== undefined)) return 0;
    return again ? 2 : 1;
  };
  return value(a) - value(b);
}

interface States {
  screen: string;
  // The tabs its rows were seen under.
  tabs: Set<string>;
  // The columns that say the state, and what they were seen to say.
  columns: Set<string>;
  seen: Set<string>;
  opened: number;
  rows: { path: Path; row: string }[];
  // The click that opened something, once one did.
  click?: Action;
}

// Records that nothing on their list tells apart may still differ: a few of them are opened.
function alikeRecords(controls: Seen[], literals: Set<string>): string[] {
  const rows = controls.map((control) => control.row!);
  const records = new Set(controls.map((control) => control.href));
  if (controls.some((control) => !control.href) || records.size < 2) return [];
  const tags = Map.groupBy(rows.flatMap((row) => row.tags.filter((tag) => !tag.control && !/\d/.test(tag.text))), (tag) => tag.at);
  const tellsApart = [...tags.values()].some((said) => {
    const values = [...new Set(said.map((tag) => tag.text))];
    return values.length > 1 && (saysState(values, rows.length) || allLiterals(values, literals));
  });
  if (tellsApart) return [];
  const taken = new Set([controls[0]!.href]);
  return controls.flatMap((control) => {
    if (taken.size >= MAX_STATES || taken.has(control.href) || control.disabled) return [];
    taken.add(control.href);
    const { row } = control;
    return [ownText(control, controls)];
  });
}

// A text that only the row of a control has.
function ownText({ row }: Seen, controls: Seen[]): string {
  const own = row!.tags.filter((tag) => controls.every((other) => other.row === row || !other.row!.text.includes(tag.text)));
  return (own.find((tag) => /\d/.test(tag.text)) ?? own[0])?.text ?? row!.text;
}

const allLiterals = (values: string[], literals: Set<string>) => values.every((value) => literals.has(asShown(value)));

// Without the source, a column says a state when it says few things, or more of them where they repeat.
const saysState = (values: string[], rows: number) => values.length <= 5 || (values.length <= MAX_STATE_ROWS && values.length * 3 <= rows * 2);

// Rows that show a state not seen yet, each by a text that only it has. A state is what a column
// says when its texts are values of the source, however many, or when it says few different things,
// as a status does; those of the source go first, then the column with the fewest, so that one with
// many, such as who is in charge, does not use up the rows.
function otherStates(controls: Seen[], known: States, literals: Set<string>): string[] {
  const rows = controls.map((control) => control.row!);
  const values = Map.groupBy(
    rows.flatMap((row) => row.tags.filter((tag) => !tag.control && !/\d/.test(tag.text))),
    (tag) => tag.at,
  );
  const said = [...values]
    .map(([at, tags]) => {
      const texts = [...new Set(tags.map((tag) => tag.text))];
      return { at, rows: tags.length, values: texts.length, written: allLiterals(texts, literals), texts };
    })
    .filter((column) => (column.rows > 1 || known.columns.has(column.at)) && (column.written || saysState(column.texts, column.rows)))
    .sort((a, b) => Number(b.written) - Number(a.written) || a.values - b.values);
  const stateIn = (row: (typeof rows)[number], at: string) => JSON.stringify([at, row.tags.find((tag) => tag.at === at)?.text ?? '']);
  const { seen } = known;
  const note = (row: (typeof rows)[number]) => said.forEach(({ at }) => seen.add(stateIn(row, at)));
  said.forEach(({ at }) => known.columns.add(at));
  // The first row is the one the control is tried on.
  if (!seen.size) note(controls.find((control) => !control.disabled)?.row ?? rows[0]!);
  const found: string[] = [];
  for (const { at, written } of said) {
    for (const [index, row] of rows.entries()) {
      if (known.opened >= (written ? MAX_STATE_ROWS : MAX_STATES) || controls[index]!.disabled || seen.has(stateIn(row, at))) continue;
      note(row);
      known.opened++;
      found.push(ownText(controls[index]!, controls));
    }
  }
  return found;
}
