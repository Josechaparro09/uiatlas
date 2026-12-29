// Runs flows against the running app, with the same safety guard as the exploration.
import { relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Browser, Page, Request } from 'playwright';
import { checkMap } from './check.ts';
import { UserError, type Project } from './config.ts';
import { listed, targetOf } from './describe.ts';
import { effectLines, surveys, type Change } from './effects.ts';
import { pageLines, pageText } from './explore/in-page.ts';
import { locate, perform, rowsHolding, strict, tells, waitFor, type Mapped } from './locate.ts';
import { launchBrowser } from './explore/index.ts';
import { routeOf } from './explore/identity.ts';
import { allowedOrigins, BlockedLog } from './explore/safety.ts';
import { arrived, assertAnswers, LATE_REVEAL, look, openPage, reset, closeOpened } from './explore/session.ts';
import { normalise } from './kinds.ts';
import { readForced, readMap } from './map-files.ts';
import type { Check, Control, Expected, Flow, Screen, Step } from './schema.ts';
import type { Problem } from './source.ts';
import { appeared, inRow, newMessages, read, short, uncheckedLine, underHeading, weakIn, weakLines, type Reading, type Told, type Unchecked, type Weak } from './unchecked.ts';

export interface FlowResult {
  id: string;
  // "partial" is a flow that was not completed because writes are blocked: it is not validated.
  status: 'passed' | 'failed' | 'partial';
  message: string;
  // What passed but may not be what was meant.
  warnings: string[];
  // Of a draft that passed, the values on its screens that no text of it covers, and the expected texts
  // that hold and prove little.
  unchecked: Unchecked[];
  weak: Weak[];
  // Of a draft that passed and writes, what differs on the screens of its role and no check covers.
  changed: Change[];
  // How much of the app was looked at for that, or why it could not be.
  looked?: string;
}

export interface Validation {
  problems: string[];
  results: FlowResult[];
  ok: boolean;
  text: string;
}

export interface ValidateOptions {
  ids?: string[];
  allowPartial?: boolean;
  browser?: Browser;
  // Milliseconds a control or a result may take to show up after the page has settled.
  patience?: number;
}

const PATIENCE = 2000;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export async function validate(project: Project, options: ValidateOptions = {}): Promise<Validation> {
  const origin = new URL(project.baseUrl).origin;
  if (!allowedOrigins(project).has(origin)) {
    throw new UserError(`Refusing to validate: the origin of "baseUrl" (${origin}) is not in "allow". Add it to "allow" in config.json.`);
  }
  const map = await readMap(project.dir);
  const wanted = options.ids ?? [];
  const unknown = wanted.find((id) => !map.flows.some((flow) => flow.name === id));
  if (unknown) throw new UserError(`There is no flow "${unknown}" in ${project.dir}/flows.`);
  const flows = map.flows.filter((flow) => !wanted.length || wanted.includes(flow.name));

  const selected = new Set(flows.map((flow) => flow.file));
  const found: Problem[] = [...map.screenProblems, ...map.flowProblems.filter((problem) => selected.has(problem.file))];
  // Without every screen, the references would only be reported as missing.
  if (!map.screenProblems.length) {
    const parsed = flows.flatMap((flow) => flow.value ?? []);
    const forced = await readForced(project.dir);
    found.push(
      ...checkMap({ screens: map.screens, flows: parsed }).map((problem) => {
        const only = forced.find((control) => problem.message.includes(`"${control.id}"`));
        if (!only) return problem;
        return { ...problem, message: `${problem.message} It was only seen when a state was forced: it exists, but no way to it was found, so a flow cannot use it.` };
      }),
    );
  }
  for (const { name, file, value } of flows) {
    if (value && value.id !== name) {
      found.push({ file, path: 'id', line: 1, column: 1, message: `The file is named "${name}.json" but the flow id is "${value.id}". Make them equal.` });
    }
  }
  const shown = (file: string) => (relative(process.cwd(), file) || file).replaceAll('\\', '/');
  const problems = found.map((p) => `${shown(p.file)}:${p.line}:${p.column} ${p.warning ? 'warning: ' : ''}${p.message}`);
  const refusing = found.filter((p) => !p.warning);
  const faulty = new Set(refusing.map((p) => p.file));

  const addresses = new Map(map.screens.map((screen) => [screen.id, screen.path]));
  const controls = new Map<string, Mapped>(
    map.screens.flatMap((screen) =>
      screen.controls.map((control) => {
        const paths = [screen.path, ...(control.alsoOn ?? []).flatMap((id) => addresses.get(id) ?? [])];
        return [control.id, { control, screen, paths }];
      }),
    ),
  );
  const results: FlowResult[] = [];
  const runnable = flows.filter((flow) => !map.screenProblems.length && !faulty.has(flow.file));
  let browser = options.browser;
  let looking: ReturnType<typeof surveys> | undefined;
  try {
    if (runnable.length) {
      await assertAnswers(project);
      browser ??= await launchBrowser(project.browser, project.allow);
      looking = surveys(project, browser, map.screens);
    }
    for (const flow of flows) {
      if (!runnable.includes(flow)) {
        const why = map.screenProblems.length ? 'not run: the screen files have problems' : 'the file has problems';
        results.push({ id: flow.name, status: 'failed', message: why, warnings: [], unchecked: [], weak: [], changed: [] });
        continue;
      }
      const warnings: string[] = [];
      const advice: Advice = { unchecked: [], weak: [] };
      const survey = surveyed(project, flow.value!) ? looking!.survey(flow.value!) : undefined;
      const clean = await survey?.before();
      if (project.reset && !clean) await reset(project);
      const outcome = await runFlow(project, browser!, flow.value!, controls, options.patience ?? PATIENCE, warnings, advice, survey);
      const passed = outcome.status === 'passed';
      const effects = passed ? await survey?.after() : undefined;
      results.push({ id: flow.name, ...outcome, warnings, ...(passed ? advice : { unchecked: [], weak: [] }), changed: [], ...effects });
    }
  } finally {
    await looking?.close();
    if (!options.browser) await browser?.close();
  }

  const count = (status: FlowResult['status']) => results.filter((result) => result.status === status).length;
  const ok = !refusing.length && !count('failed') && (options.allowPartial || !count('partial'));
  const words = { passed: 'PASS', failed: 'FAIL', partial: 'PARTIAL' };
  const loose = results.filter(({ unchecked, weak, changed }) => unchecked.some((each) => !each.before) || weak.length || changed.length).length;
  const total = `Total: ${count('passed')} passed${loose ? ` (${loose} with results not checked)` : ''}, ${count('failed')} failed, ${count('partial')} not completed (of ${results.length})`;
  const lines = results.flatMap((result) => [
    `${words[result.status]} ${result.id}: ${result.message}`,
    ...result.warnings.map((line) => `  warning: ${line}`),
    ...result.unchecked.map(uncheckedLine),
    ...weakLines(result.weak),
    ...(result.looked === undefined ? [] : effectLines({ changed: result.changed, looked: result.looked })),
  ]);
  const text = [...problems, ...(results.length ? [...lines, total] : [`No flows in ${shown(project.dir)}/flows to validate.`])].join('\n');
  return { problems, results, ok, text };
}

class Failure extends Error {}

type Advice = Pick<FlowResult, 'unchecked' | 'weak'>;

// Which screen an address is of, whatever it asks of it.
const screenAt = (address: string) => routeOf(new URL(address, 'http://app'));

// Whether to look at what a flow changes. Without a reset, what was there before it cannot be told from
// what an earlier run left.
const surveyed = (project: Project, flow: Flow) =>
  flow.status === 'draft' && project.reset !== undefined && project.writes === 'allow' && project.roles[flow.role] !== undefined && flow.steps.some((step) => 'effect' in step && step.effect === 'write');

async function runFlow(
  project: Project,
  browser: Browser,
  flow: Flow,
  controls: Map<string, Mapped>,
  patience: number,
  warnings: string[],
  { unchecked, weak }: Advice,
  survey?: Survey,
): Promise<Pick<FlowResult, 'status' | 'message'>> {
  const failed = (message: string) => ({ status: 'failed' as const, message });
  const role = project.roles[flow.role];
  if (!role) return failed(`the role "${flow.role}" is not in "roles" of config.json`);
  const run = {
    project,
    browser,
    role: { name: flow.role, query: role.query ?? {}, storageState: role.storageState },
    blocked: new BlockedLog(),
    cache: new Map(),
  };
  const opened = await openPage(run);
  const { context, page, goto } = opened;
  try {
    const writes = watchWrites(project, opened);
    const draft = flow.status === 'draft';
    const note = (where: string, texts: string[], more: Partial<Unchecked> = {}) => {
      if (texts.length) unchecked.push({ where, texts, ...more });
      return more.before ? [] : texts;
    };
    // What is expected on each screen, by what the end or a check looks at.
    const looks = (flow.checks ?? []).map((check) => ({ at: screenAt(check.goto), expected: check.expect }));
    const given = new Set<string>();
    const toldOf = (expected: Expected): Told => {
      const at = screenAt(page.url());
      const { visible } = expected;
      const control = visible === undefined ? undefined : controls.get(visible)!.control;
      return { expected, others: looks.flatMap((each) => (each.at === at && each.expected !== expected ? [each.expected] : [])), given, ...(control ? { tells: (text: string) => tells(control, text) } : {}) };
    };
    const weigh = (where: string, after: Reading, expected: Expected) => weak.push(...weakIn(after, expected).map((each) => ({ where, ...each })));
    // What the checks show before anything is done, seen from a page of its own.
    const earlier = await lookFirst(run, flow, controls, patience);
    await goto(flow.start);
    // What loading the page sends belongs to no step.
    writes.length = 0;
    const { visible, row } = flow.expect;
    const gone = listed(flow.expect.gone);
    const still = listed(flow.expect.still);
    const early = await alreadyThere(page, controls, flow.expect);
    if (early) return failed(early);
    // Which of what should be gone was ever there.
    const wereThere = new Set<string>();
    const watchGone = async () => {
      for (const unwanted of gone) if (!wereThere.has(unwanted) && (await shows(page, unwanted))) wereThere.add(unwanted);
    };
    // Which of what should stay was there before the first writing request.
    const stayed = new Set<string>();
    const lacking = new Map<string, string>();
    let changed = false;
    const watchStill = async () => {
      for (const wanted of still) {
        if (stayed.has(wanted) || changed || writes.length) continue;
        const missing = await missingText(page, wanted, row, 'before');
        // Looked at again: a request may have left while the page was read.
        if (missing) lacking.set(wanted, missing);
        else if (!writes.length) stayed.add(wanted);
      }
    };
    const watch = async () => {
      await watchGone();
      await watchStill();
      await survey?.pass(page);
    };
    await watch();

    // What the end is compared with: the page right before the step that writes, or else before the
    // last one that acts.
    const writing = flow.steps.findIndex((step) => 'effect' in step && step.effect === 'write');
    const since = writing >= 0 ? writing : flow.steps.findLastIndex((step) => !('goto' in step) && !('waitFor' in step));
    const first = draft ? await read(page, row) : undefined;
    let baseline = first;

    // The last step that acted: a write it causes may only show while the next one waits.
    let acting: { number: number; id: string; write: boolean; sent: boolean } | undefined;
    const unmarked = () => {
      if (!acting || acting.write || !writes.length) return;
      throw new Failure(`step ${acting.number}, control "${acting.id}": it sends ${writes[0]} but the step has no "effect": "write"`);
    };
    const closeStep = () => {
      if (!acting) return;
      unmarked();
      acting.sent ||= writes.length > 0;
      if (acting.write && !acting.sent) {
        throw new Failure(`step ${acting.number}, control "${acting.id}": it is marked "effect": "write" but sends no writing request`);
      }
    };

    for (const [index, step] of flow.steps.entries()) {
      const number = index + 1;
      if ('goto' in step) {
        closeStep();
        acting = undefined;
        changed ||= writes.length > 0;
        await goto(step.goto);
        writes.length = 0;
        await watch();
        continue;
      }
      const id = targetOf(step)!;
      if (!('waitFor' in step)) {
        closeStep();
        acting = undefined;
      }
      const where = `step ${number}, control "${id}"`;
      const problem = await doStep(opened, controls, step, patience, where, warnings, async () => {
        if (draft && index === since) baseline = await read(page, row);
        // The page may have loaded more while the control was waited for.
        await watchStill();
        changed ||= writes.length > 0;
        writes.length = 0;
      });
      if (problem) return failed(`${where}: ${problem}`);
      if (!('waitFor' in step)) acting = { number, id, write: 'effect' in step && step.effect === 'write', sent: false };
      await watch();
      unmarked();
      if (acting) acting.sent ||= writes.length > 0;
      if (writes.length && project.writes === 'block') {
        return { status: 'partial', message: `checked up to step ${number}, not completed: writes are blocked` };
      }
    }
    const unmet = await unmetResult(page, controls, flow.expect, patience);
    // A request may leave late, after the last step has settled.
    if (writes.length && project.writes === 'block') {
      unmarked();
      return { status: 'partial', message: `checked up to step ${flow.steps.length}, not completed: writes are blocked` };
    }
    if (unmet) return failed(unmet);
    const never = gone.find((unwanted) => !wereThere.has(unwanted));
    if (never !== undefined) return failed(neverGone(never));
    // A flow that writes nothing may show it at any moment.
    await watchStill();
    const unseen = changed || writes.length ? still.find((wanted) => !stayed.has(wanted)) : undefined;
    if (unseen !== undefined) return failed(neverStill(unseen, row, lacking.get(unseen)));
    closeStep();
    let shown: string[] = [];
    if (baseline && first) {
      const after = await read(page, row);
      const told = toldOf(flow.expect);
      if (row === undefined) shown = note('at the end', [...newMessages(baseline, after, told), ...appeared(baseline, after, first, told)]);
      else {
        const where = `at the end in the row of "${row}"`;
        shown = [...note('at the end', newMessages(baseline, after, told), { messages: true }), ...note(where, inRow(baseline, after, told, 'new'))];
        note(where, inRow(baseline, after, { ...told, given: new Set() }, 'before'), { before: true });
      }
      weigh('at the end', after, flow.expect);
    }
    survey?.looked.push({ path: routeOf(page.url()), expected: flow.expect, shown });
    looks.push({ at: screenAt(page.url()), expected: flow.expect });
    const checks = flow.checks ?? [];
    for (const [index, check] of checks.entries()) {
      const where = checkName(index, check);
      await within(where, async () => {
        await goto(check.goto);
        writes.length = 0;
        const problem = await checkSteps(opened, controls, check, patience, where, writes, warnings);
        if (problem) throw new Failure(problem);
        const unmet = await unmetResult(page, controls, check.expect, patience);
        if (writes.length) throw new Failure(`${where}: it sends ${writes[0]}, but a check only looks`);
        if (unmet) throw new Failure(`${where}: ${unmet}`);
        const looked = { path: routeOf(page.url()), expected: check.expect, shown: [] as string[] };
        survey?.looked.push(looked);
        await survey?.pass(page);
        if (!first) return;
        const { row } = check.expect;
        const before = earlier[index];
        const after = await read(page, row);
        const told = toldOf(check.expect);
        if (row !== undefined) looked.shown = note(`${where} in the row of "${row}"`, inRow(before, after, told, 'new'));
        else looked.shown = note(where, appeared(before ?? first, after, first, told));
        weigh(where, after, check.expect);
      });
    }
    const count = (many: number, one: string) => `${many} ${many === 1 ? one : `${one}s`}`;
    const held = checks.length ? `, ${count(checks.length, 'check')}` : '';
    return { status: 'passed', message: `passed (${count(flow.steps.length, 'step')}${held})` };
  } catch (error) {
    if (error instanceof UserError) throw error;
    if (error instanceof Failure) return failed(error.message);
    return failed((error as Error).message.split('\n')[0]!);
  } finally {
    await context.close();
  }
}

type Opened = Awaited<ReturnType<typeof openPage>>;
type Survey = ReturnType<ReturnType<typeof surveys>['survey']>;

const checkName = (index: number, check: Check) => `check ${index + 1} (${check.goto})`;
const neverGone = (text: string) => `the text "${text}" was never on the page, so its absence proves nothing`;
const neverStill = (text: string, row: string | undefined, missing: string | undefined) => {
  const where = row === undefined ? 'on the page' : `in the row or card of "${row}"`;
  return `the text "${text}" was never ${where} before the change, so finding it at the end proves nothing${missing ? ` (${missing})` : ''}`;
};

// Requests that would change data, sent to the app itself.
function watchWrites(project: Project, { context }: Opened): string[] {
  const writes: string[] = [];
  const allowed = allowedOrigins(project);
  context.on('request', (request: Request) => {
    const url = new URL(request.url());
    if (!SAFE_METHODS.has(request.method()) && allowed.has(url.origin)) writes.push(`${request.method()} ${url.pathname}`);
  });
  return writes;
}

// Does a step other than "goto", and says why it cannot be done. "acting" runs just before the page is used.
async function doStep(
  { page, settle }: Opened,
  controls: Map<string, Mapped>,
  step: Exclude<Step, { goto: string }>,
  patience: number,
  where: string,
  warnings: string[],
  acting: () => Promise<void>,
): Promise<string | undefined> {
  const waiting = 'waitFor' in step;
  const found = await waitFor(page, controls.get(targetOf(step)!)!, patience, !waiting, waiting, step.row, () => closeOpened(page, settle));
  if (typeof found === 'string') return found;
  if (found.repeats > 1 && step.row === undefined && !waiting) {
    warnings.push(`${where}: ${found.repeats} of them are on the page and the first was used; add "row" to say which`);
  }
  if (waiting) {
    await settle();
    return undefined;
  }
  await acting();
  const problem = await perform(page, settle, step, found.target, patience);
  if (!problem) await arrived(page, settle);
  return problem;
}

// Says where an error happened that does not say so itself.
async function within(where: string, run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch (error) {
    if (error instanceof UserError || error instanceof Failure) throw error;
    throw new Failure(`${where}: ${(error as Error).message.split('\n')[0]}`);
  }
}

// Does the steps of a check, on a page that is at its address, and says why one cannot be done. A step
// that sends a writing request fails the flow.
async function checkSteps(
  opened: Opened,
  controls: Map<string, Mapped>,
  check: Check,
  patience: number,
  name: string,
  writes: string[],
  warnings: string[],
): Promise<string | undefined> {
  for (const [index, step] of (check.steps ?? []).entries()) {
    const id = targetOf(step);
    const where = `${name}, step ${index + 1}${id === undefined ? '' : `, control "${id}"`}`;
    let problem: string | undefined;
    await within(where, async () => {
      if ('goto' in step) {
        await opened.goto(step.goto);
        writes.length = 0;
      } else problem = await doStep(opened, controls, step, patience, where, warnings, async () => {});
    });
    if (writes.length) throw new Failure(`${where}: it sends ${writes[0]}, but a check only looks`);
    if (problem) return `${where}: ${problem}`;
  }
  return undefined;
}

// Runs each check before the flow does anything: what the task is to bring must not be there yet,
// and what it is to take away or leave must. A check whose steps cannot be done yet shows nothing.
async function lookFirst(run: Parameters<typeof openPage>[0], flow: Flow, controls: Map<string, Mapped>, patience: number) {
  // What each check showed then, for a draft: as far as its steps could be done.
  const shown: (Reading | undefined)[] = [];
  if (!flow.checks) return shown;
  const opened = await openPage(run);
  try {
    const { page, goto } = opened;
    const writes = watchWrites(run.project, opened);
    // Long enough for what a page holds back, without waiting for what is rightly not there.
    const quick = Math.min(patience, LATE_REVEAL);
    for (const [index, check] of flow.checks.entries()) {
      const name = checkName(index, check);
      await within(name, async () => {
        const { row } = check.expect;
        const gone = listed(check.expect.gone);
        const still = listed(check.expect.still);
        await goto(check.goto);
        writes.length = 0;
        // What has to be there is worth the whole wait.
        const problem = await checkSteps(opened, controls, check, gone.length || still.length ? patience : quick, name, writes, []);
        const started = Date.now();
        for (;;) {
          const early = problem ? undefined : await alreadyThere(page, controls, check.expect);
          if (early) throw new Failure(`${name}: ${early}`);
          let unseen: string | undefined;
          for (const unwanted of gone) if (!unseen && (problem || !(await shows(page, unwanted)))) unseen = neverGone(unwanted);
          for (const wanted of still) {
            const missing = unseen || problem ? undefined : await missingText(page, wanted, row, 'before');
            if (missing || (problem && !unseen)) unseen = neverStill(wanted, row, missing);
          }
          const waited = Date.now() - started;
          if (!unseen && (problem || waited >= quick)) break;
          if (unseen && (problem || waited >= patience)) throw new Failure(`${name}: ${unseen}${problem ? ` (${problem.slice(name.length + 2)})` : ''}`);
          await sleep(100);
        }
        if (writes.length) throw new Failure(`${name}: it sends ${writes[0]}, but a check only looks`);
        if (flow.status === 'draft') shown[index] = await read(page, row);
      });
    }
  } finally {
    await opened.context.close();
  }
  return shown;
}

const STAYS = 'What the task must leave as it is goes in "still"';

// Why the expected result is already there, which would leave it proving nothing.
async function alreadyThere(page: Page, controls: Map<string, Mapped>, expected: Expected): Promise<string | undefined> {
  const { visible, row } = expected;
  if (visible && locate(strict(controls.get(visible)!, true), (await look(page)).controls, row).matches.length) {
    return `the expected result "${visible}" is already there before the first step, so it proves nothing`;
  }
  const there: { said: string; found: string }[] = [];
  for (const wanted of listed(expected.text)) {
    if (await missingText(page, wanted, row)) continue;
    const line = await holder(page, wanted, row);
    there.push({ said: `"${wanted}"`, found: line === undefined ? '' : ` (in "${line}")` });
  }
  const [one] = there;
  if (there.length === 1) return `the expected text ${one!.said} is already there before the first step${one!.found}, so it proves nothing. ${STAYS}`;
  if (there.length) return `the expected texts ${there.map(({ said, found }) => said + found).join(', ')} are already there before the first step, so they prove nothing. ${STAYS}`;
  return undefined;
}

// The line that holds a text and more, which shows where it was found; nothing when a line is the
// text itself.
async function holder(page: Page, text: string, row: string | undefined): Promise<string | undefined> {
  const wanted = normalise(text);
  let lines: string[];
  if (row === undefined) lines = [...(await page.evaluate(pageText)), ...(await look(page)).messages.map((message) => message.name)];
  else {
    const [record] = (await look(page, false, normalise(row))).records ?? [];
    lines = record ? [...(record.cells ?? []).map((cell) => cell.value), ...record.tags.map((tag) => tag.text), ...record.near, record.text] : [];
  }
  const holding = lines.filter((line) => normalise(line).includes(wanted)).sort((a, b) => a.length - b.length);
  return holding[0] === undefined || normalise(holding[0]) === wanted ? undefined : short(holding[0]);
}

// Waits for the expected result, and says how it does not hold if it does not.
async function unmetResult(page: Page, controls: Map<string, Mapped>, expected: Expected, patience: number): Promise<string | undefined> {
  const { visible, row } = expected;
  const mapped = visible === undefined ? undefined : controls.get(visible)!;
  const result = mapped && (await waitFor(page, strict(mapped, true), patience, false, true, row));
  if (typeof result === 'string') return `the expected result "${visible}" did not appear${row ? `: ${result}` : await instead(page, mapped!)}`;
  return unmetText(page, expected, patience);
}

// What is where the map has an expected control, or else the messages on the page.
async function instead(page: Page, mapped: Mapped): Promise<string> {
  const { controls, messages } = await look(page);
  const [there] = locate(mapped, controls).matches;
  if (there?.name) return `: in its place is "${short(there.name)}"`;
  const said = messages.slice(0, 3).map((message) => `"${short(message.name)}"`);
  return said.length ? `: the page says ${said.join(', ')}` : '';
}

// Whether the page shows a text, or has it as a value under its heading.
const shows = async (page: Page, text: string) =>
  (await page.evaluate(pageText)).join(' ').toLowerCase().includes(normalise(text)) || (text.includes(':') && (underHeading(text, await page.evaluate(pageLines))?.holds ?? false));

// Why the page does not show a text, in the row or card of "row" if given; nothing if it does. A text
// that had to stay must be there now, so a message that has gone does not count.
async function missingText(page: Page, text: string, row: string | undefined, as: 'expected' | 'before' | 'kept' = 'expected'): Promise<string | undefined> {
  const wanted = normalise(text);
  // What is under its heading instead.
  const other = (shown: string) => ({ expected: `the expected "${text}" is ${shown}`, before: `it was ${shown}`, kept: `the text "${text}" should have stayed, but it is ${shown}` })[as];
  const absent = {
    expected: `the expected text "${text}" did not appear`,
    before: 'it was not there',
    kept: `the text "${text}" should have stayed, but it is not there`,
  }[as];
  if (row === undefined) {
    if (await shows(page, text)) return undefined;
    // A message that came and went was shown too.
    const said = as !== 'expected' ? [] : (await look(page)).messages.map((message) => message.name);
    if (said.some((message) => normalise(message).includes(wanted))) return undefined;
    const under = text.includes(':') ? underHeading(text, await page.evaluate(pageLines))?.lines : undefined;
    if (under) return other(`${[...new Set(under.map((line) => `"${short(line.value)}"`))].slice(0, 3).join(', ')} on the page`);
    const near = closest(wanted, [...(await page.evaluate(pageText)), ...said]);
    return near ? `${absent}; the closest text shown is "${near}"` : absent;
  }
  const { records = [] } = await look(page, false, normalise(row));
  const [record] = records;
  if (!record) return `${absent}: no row or card on the page contains "${row}"`;
  if (records.length > 1) return `${absent}: ${rowsHolding(row, records.map((each) => each.text))}`;
  if ([record.text, ...record.near].some((part) => normalise(part).includes(wanted))) return undefined;
  const cells = record.cells ?? [];
  const beside = text.includes(':') ? underHeading(text, await page.evaluate(pageLines, true)) : undefined;
  if (beside?.holds) return undefined;
  // "Heading: value" says what the whole of the cell under that heading is.
  for (let at = text.indexOf(':'); at > 0; at = text.indexOf(':', at + 1)) {
    const heading = normalise(text.slice(0, at));
    const under = cells.filter((cell) => cell.headings.some((each) => normalise(each) === heading));
    if (!under.length) continue;
    if (under.some((cell) => normalise(cell.value) === normalise(text.slice(at + 1)))) return undefined;
    return other(`"${under[0]!.value}" in the row of "${row}"`);
  }
  if (beside) return other(`"${beside.lines[0]!.value}" in the row of "${row}"`);
  const whole = [...record.near, record.text].reverse().join(' | ');
  const near = closest(wanted, [...record.tags.map((tag) => tag.text), ...cells.map((cell) => cell.value), ...record.near], LONG);
  const where = `${absent} in the row or card of "${row}"`;
  return near ? `${where}; closest to it is "${near}"; it shows "${short(whole, LONG)}"` : `${where}, which shows "${short(whole, LONG)}"`;
}

// How much of a row is shown: enough for the part that differs.
const LONG = 300;

// The line that shares the most pairs of letters with the wanted text, if enough of them.
function closest(wanted: string, lines: string[], most?: number): string | undefined {
  const pairs = (text: string) => new Set(Array.from({ length: Math.max(0, text.length - 1) }, (_, i) => text.slice(i, i + 2)));
  const target = pairs(wanted);
  let best: { line: string; score: number } | undefined;
  for (const line of lines) {
    const own = pairs(normalise(line));
    const score = (2 * [...own].filter((pair) => target.has(pair)).length) / (own.size + target.size);
    if (score > (best?.score ?? 0.4)) best = { line, score };
  }
  return best && short(best.line, most);
}

// Which expected text does not hold, after giving the page the time to get there.
async function unmetText(page: Page, expected: Expected, patience: number): Promise<string | undefined> {
  const { row } = expected;
  const deadline = Date.now() + patience;
  for (;;) {
    let unmet: string | undefined;
    for (const wanted of listed(expected.text)) unmet ??= await missingText(page, wanted, row);
    for (const unwanted of listed(expected.gone)) {
      if (!unmet && (await shows(page, unwanted))) unmet = `the text "${unwanted}" is still on the page, but it should be gone`;
    }
    for (const wanted of listed(expected.still)) unmet ??= await missingText(page, wanted, row, 'kept');
    if (!unmet || Date.now() > deadline) return unmet;
    await sleep(100);
  }
}
