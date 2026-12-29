// Compares what the code says with what the browser showed, and writes the map.
import type { ForcedControl } from '../explore/forcing.ts';
import type { Project } from '../config.ts';
import type { ExploredControl, ExploreResult } from '../explore/index.ts';
import { normalise } from '../kinds.ts';
import type { Control, Notes, Screen, Step } from '../schema.ts';
import type { ScanControl, ScanResult } from '../scan/index.ts';
import { match, type Matches } from './match.ts';
import { applyNotes } from './notes.ts';

export interface Counts {
  confirmed: number;
  unreached: number;
}

export interface CodeEntry {
  file: string;
  line: number;
  kind: Control['kind'];
  name: string | null;
  nameExpression?: string;
  nameOptions?: string[];
  hint?: string;
}

export interface BrowserEntry {
  id: string;
  kind: Control['kind'];
  name: string | null;
  roles: string[];
}

export interface Coverage {
  version: '1';
  // Null when it cannot be calculated; `unavailable` then says why.
  percentage: number | null;
  unavailable?: string;
  totals: {
    code: { total: number; confirmed: number; unreached: number; uncertain: number };
    browser: { total: number; confirmed: number; observed: number; uncertain: number };
  };
  // "unseen" lists values of a repeated control that no control in the browser had.
  confirmed: (CodeEntry & { ids: string[]; unseen?: string[] })[];
  observed: BrowserEntry[];
  // Forms that took none of the values tried on them.
  rejected?: ExploreResult['rejected'];
  // For each condition that something unreached is behind, the names the code gives under it that
  // nothing in the browser had. A library may draw controls from them.
  behind?: { file: string; line: number; condition: string; names: string[] }[];
  // "note" is the reason given in notes.json; "reason" stays what the evidence says.
  unreached: (CodeEntry & { reason: string; origin: 'inferred'; note?: string })[];
  uncertain: ((({ side: 'code'; ids: string[] } & CodeEntry) | ({ side: 'browser' } & BrowserEntry)) & { reason: string })[];
  unreadable: ScanResult['unreadable'];
  limit: ExploreResult['limit'];
  // A limit cut the run, so a role may be able to use more than is listed for it.
  rolesIncomplete: boolean;
  blocked: ExploreResult['blocked'];
  failures: string[];
  // Code controls per screen and per role. Unreached ones count for the screens that share their file.
  screens: Record<string, Counts>;
  roles: Record<string, Counts>;
  unplaced: number;
  warnings: string[];
  // Entries of notes.json that do not fit.
  problems: string[];
  // Seen only when a component state was forced: they exist, but no way to them was found.
  forced?: (ForcedControl & { source?: string })[];
}

export interface Report {
  screens: Screen[];
  coverage: Coverage;
  summary: string;
}

export function report(project: Project, scanned: ScanResult, seen: ExploreResult, notes?: Notes): Report {
  const explored = gathered(seen, match(scanned.controls, seen.controls, scanned.imports));
  const matches = match(scanned.controls, explored.controls);
  const coverage: Coverage = {
    version: '1',
    percentage: null,
    totals: {
      code: { total: scanned.controls.length, confirmed: 0, unreached: 0, uncertain: 0 },
      browser: { total: explored.controls.length, confirmed: 0, observed: 0, uncertain: 0 },
    },
    confirmed: [],
    observed: [],
    unreached: [],
    uncertain: [],
    unreadable: scanned.unreadable,
    limit: explored.limit,
    rolesIncomplete: explored.limit.hit !== null,
    blocked: explored.blocked,
    failures: explored.failures,
    screens: {},
    roles: {},
    unplaced: 0,
    warnings: explored.warnings ?? [],
    problems: [],
  };

  const entry = ({ file, line, kind, name, nameExpression, nameOptions, hint }: ScanControl): CodeEntry => ({
    file,
    line,
    kind,
    name,
    ...(nameExpression ? { nameExpression } : {}),
    ...(nameOptions ? { nameOptions } : {}),
    ...(hint ? { hint } : {}),
  });
  // What was not reached in the file of a form that took no values may lie behind it, and so may what
  // is in a part that only that file brings in. Nothing else is guessed.
  const behind = new Map<string, string[]>();
  for (const form of explored.rejected ?? []) {
    const screen = explored.screens.find((item) => item.path === form.screen)?.id;
    const files = scanned.controls.flatMap((control) => {
      const verdict = matches.code.get(control)!;
      const isButton = (c: ExploredControl) => 'ids' in verdict && verdict.ids.includes(c.id) && c.screen === screen && c.samples.includes(form.button);
      return verdict.status === 'confirmed' && explored.controls.some(isButton) ? [control.file] : [];
    });
    const reason = `the form at ${form.screen} did not accept the values: ${form.error}`;
    const imported = Object.entries(scanned.imports ?? {});
    for (const file of new Set(files)) {
      const own = (scanned.imports?.[file] ?? []).filter((part) => imported.every(([from, parts]) => from === file || !parts.includes(part)));
      for (const holder of new Set([file, ...own])) behind.set(holder, [...(behind.get(holder) ?? []), reason]);
    }
  }
  for (const control of scanned.controls) {
    const verdict = matches.code.get(control)!;
    if (verdict.status === 'confirmed') {
      const names = new Set(explored.controls.filter((c) => 'ids' in verdict && verdict.ids.includes(c.id)).flatMap((c) => c.samples.map(normalise)));
      const unseen = (control.nameOptions ?? []).filter((option) => !names.has(normalise(option)));
      coverage.confirmed.push({ ...entry(control), ids: verdict.ids, ...(unseen.length ? { unseen } : {}) });
    } else if (verdict.status === 'uncertain') {
      coverage.uncertain.push({ side: 'code', ...entry(control), ids: verdict.ids, reason: verdict.reason });
    } else coverage.unreached.push({ ...entry(control), reason: whyUnreached(control, explored, behind), origin: 'inferred' });
  }
  const behindWhat = namedBehind(scanned, coverage.unreached, explored.controls);
  if (behindWhat.length) coverage.behind = behindWhat;
  if (explored.forced?.controls.length) {
    coverage.forced = explored.forced.controls.map((control) => {
      const site = scanned.controls.find((item) => item.kind === control.kind && item.name !== null && normalise(item.name) === normalise(control.name));
      return { ...control, ...(site ? { source: `${site.file}:${site.line}` } : {}) };
    });
  }
  coverage.totals.code.confirmed = coverage.confirmed.length;
  coverage.totals.code.unreached = coverage.unreached.length;
  coverage.totals.code.uncertain = coverage.uncertain.length;

  const applied = applyNotes(notes, explored.controls, coverage.unreached);
  coverage.problems = applied.problems;
  countByScreenAndRole(coverage, project, explored);
  coverage.confirmed = coverage.confirmed.map((item) => ({ ...item, ids: item.ids.map(applied.id) }));
  for (const item of coverage.uncertain) if (item.side === 'code') item.ids = item.ids.map(applied.id);
  coverage.failures = explored.failures.map(applied.text);
  if (explored.rejected) coverage.rejected = explored.rejected;
  coverage.limit = { ...explored.limit, queued: explored.limit.queued.map(applied.text) };
  coverage.warnings = coverage.warnings.map(applied.text);

  const screens = explored.screens.map((screen): Screen => ({ version: '1', ...screen, controls: [] }));
  const sourceOf = chooseSource(explored, matches, scanned.imports ?? {});
  for (const control of explored.controls) {
    const { kind, name, roles, reach, locator, guide, alsoOn } = control;
    const id = applied.id(control.id);
    const found = matches.browser.get(control.id);
    const browser = { id, kind, name, ...(control.aliases ? { aliases: control.aliases } : {}), roles };
    const description = applied.description(control.id);
    const confirmed = !!found?.sites.length;
    if (confirmed) coverage.totals.browser.confirmed++;
    else if (found?.doubt) {
      coverage.totals.browser.uncertain++;
      coverage.uncertain.push({ side: 'browser', ...browser, reason: found.doubt });
    } else {
      coverage.totals.browser.observed++;
      coverage.observed.push(browser);
    }
    const site = sourceOf(control);
    screens.find((screen) => screen.id === control.screen)!.controls.push({
      ...browser,
      origin: confirmed ? 'confirmed' : 'observed',
      ...(description ? { description } : {}),
      ...(alsoOn ? { alsoOn } : {}),
      ...(guide ? { guide } : {}),
      ...(explored.limit.hit && Object.keys(project.roles).some((role) => !roles.includes(role)) ? { rolesIncomplete: true } : {}),
      ...(reach ? { reach: reach.map((step) => renamedStep(step, applied.id)) } : {}),
      ...(locator ? { locator } : {}),
      ...(site ? { source: { file: site.file, line: site.line } } : {}),
    });
  }

  if (project.source.length === 0) coverage.unavailable = 'no "source" is given in config.json';
  else if (scanned.unreadable.length) coverage.unavailable = `${scanned.unreadable.length} source file(s) cannot be read`;
  else if (scanned.controls.length === 0) coverage.unavailable = 'no control was found in the source';
  else coverage.percentage = Math.floor((coverage.totals.code.confirmed / scanned.controls.length) * 100);

  return { screens, coverage, summary: summarise(coverage, project) };
}

// Controls named after records that one repeated place in the code makes are one entry, however many
// of them the browser showed. Fixed names, even written as a list, stay apart.
function gathered(explored: ExploreResult, matches: Matches): ExploreResult {
  const place = (control: ExploredControl) => {
    const [site, ...others] = matches.browser.get(control.id)?.sites ?? [];
    if (!site || others.length || !site.repeated || !site.namePattern || control.guide) return control.id;
    return `${control.screen}|${control.layer}|${control.kind}|${site.file}:${site.line}|${site.namePattern}`;
  };
  const groups = [...Map.groupBy(explored.controls, place).values()];
  const kept = new Map(groups.flatMap((group) => group.map((control) => [control.id, group[0]!.id] as const)));
  if (kept.size === groups.length) return explored;
  const union = (lists: string[][]) => [...new Set(lists.flat())];
  const controls = groups.map((group): ExploredControl => {
    const [first] = group;
    const roles = union(group.map((control) => control.roles));
    const samples = union(group.map((control) => control.samples));
    const alsoOn = union(group.map((control) => control.alsoOn ?? []));
    const name = group.every((control) => control.name === first!.name) ? first!.name : null;
    return { ...first!, name, roles, samples, ...(alsoOn.length ? { alsoOn } : {}) };
  });
  const id = (old: string) => kept.get(old) ?? old;
  return { ...explored, controls: controls.map((control) => ({ ...control, ...(control.reach ? { reach: control.reach.map((step) => renamedStep(step, id)) } : {}) })) };
}

// The names written under the conditions that unreached controls sit behind.
function namedBehind(scanned: ScanResult, unreached: Coverage['unreached'], seen: ExploredControl[]) {
  const shown = new Set(seen.flatMap((control) => control.samples.map(normalise)));
  const missed = new Set(
    scanned.controls.filter((control) => control.reachable && unreached.some((item) => item.file === control.file && item.line === control.line)).map((c) => `${c.file}|${c.conditions[0]}`),
  );
  const written = (scanned.written ?? []).filter((item) => missed.has(`${item.file}|${item.conditions[0]}`) && !shown.has(normalise(item.text)));
  return [...Map.groupBy(written, (item) => `${item.file}|${item.conditions[0]}`).values()].map((same) => ({
    file: same[0]!.file,
    line: same[0]!.line,
    condition: same[0]!.conditions[0]!,
    names: [...new Set(same.map((item) => item.text))],
  }));
}

function renamedStep(step: Step, id: (old: string) => string): Step {
  if ('click' in step) return { ...step, click: id(step.click) };
  if ('fill' in step) return { ...step, fill: id(step.fill) };
  if ('select' in step) return { ...step, select: id(step.select) };
  if ('waitFor' in step) return { ...step, waitFor: id(step.waitFor) };
  return step;
}

// Several places in the code may share a name. The one meant belongs with the controls of the same
// screen and layer that stand for one place only: in their file, or importing or imported by it.
// When that does not decide, no place is named.
function chooseSource(explored: ExploreResult, matches: Matches, imports: Record<string, string[]>) {
  const placeOf = (control: ExploredControl) => `${control.screen}|${control.layer}`;
  const certain = new Map<string, Set<string>>();
  for (const control of explored.controls) {
    const sites = matches.browser.get(control.id)?.sites;
    if (sites?.length !== 1) continue;
    certain.set(placeOf(control), (certain.get(placeOf(control)) ?? new Set()).add(sites[0]!.file));
  }
  return (control: ExploredControl): ScanControl | undefined => {
    const sites = matches.browser.get(control.id)?.sites ?? [];
    if (sites.length < 2) return sites[0];
    const files = [...(certain.get(placeOf(control)) ?? [])];
    const same = sites.filter((site) => files.includes(site.file));
    if (same.length) return same.length === 1 ? same[0] : undefined;
    const linked = sites.filter((site) => files.some((file) => imports[file]?.includes(site.file) || imports[site.file]?.includes(file)));
    return linked.length === 1 ? linked[0] : undefined;
  };
}

function countByScreenAndRole(coverage: Coverage, project: Project, explored: ExploreResult) {
  const controls = new Map(explored.controls.map((control) => [control.id, control]));
  const confirmed = coverage.confirmed.map((item) => ({ file: item.file, controls: item.ids.flatMap((id) => controls.get(id) ?? []) }));
  const files = new Map(explored.screens.map((screen) => [screen.id, new Set<string>()]));
  for (const item of confirmed) for (const control of item.controls) files.get(control.screen)?.add(item.file);
  for (const [screen, inScreen] of files) {
    coverage.screens[screen] = {
      confirmed: confirmed.filter((item) => item.controls.some((c) => c.screen === screen)).length,
      unreached: coverage.unreached.filter((item) => inScreen.has(item.file)).length,
    };
  }
  coverage.unplaced = coverage.unreached.filter((item) => ![...files.values()].some((set) => set.has(item.file))).length;
  const uncertain = coverage.uncertain.filter((item) => item.side === 'code').length;
  for (const role of Object.keys(project.roles)) {
    const count = confirmed.filter((item) => item.controls.some((c) => c.roles.includes(role))).length;
    coverage.roles[role] = { confirmed: count, unreached: coverage.totals.code.total - uncertain - count };
  }
}

function whyUnreached(control: ScanControl, explored: ExploreResult, behind: Map<string, string[]>): string {
  if (!control.reachable) return 'module never imported';
  const reasons = [
    ...(behind.get(control.file) ?? []),
    ...control.conditions.filter((c) => c.startsWith('in the step ')),
    ...insideOf(control.conditions.filter((c) => !c.startsWith('in the step '))),
    ...(explored.limit.hit ? [`the exploration stopped at its ${explored.limit.hit} limit`] : []),
  ];
  return reasons.join('; ') || 'unknown';
}

const insideOf = (conditions: string[]) => (conditions.length ? [`inside condition ${conditions.map((c) => `\`${c}\``).join(' and ')}`] : []);

const LISTED = 20;

// What to read first when a limit cut the run.
export function limitWarning({ hit, queued }: Coverage['limit'], project: Project): string[] {
  if (!hit) return [];
  return [
    `INCOMPLETE: the exploration stopped at its ${hit} limit with ${queued.length} actions left, so controls may be missing and roles may be incomplete.`,
    `Raise "limits.${hit}" (now ${project.limits[hit]}) in config.json, then run explore and report again.`,
  ];
}

function summarise(coverage: Coverage, project: Project): string {
  const { code, browser } = coverage.totals;
  const options = (names?: string[]) => (names ? ` (${names.map((name) => `"${name}"`).join(', ')})` : '');
  const named = (item: { kind: string; name: string | null; nameExpression?: string; nameOptions?: string[]; hint?: string }) =>
    `${item.kind} ${item.name !== null ? `"${item.name}"` : item.nameExpression ? `{${item.nameExpression}}` : `(no name found in the source${item.hint ? `, ${item.hint}` : ''})`}`;
  const list = (title: string, lines: string[], most = LISTED) => {
    if (!lines.length) return [];
    const more = lines.length > most ? [`  ... ${lines.length - most} more in coverage.json`] : [];
    return [`${title}:`, ...lines.slice(0, most).map((line) => `  ${line}`), ...more];
  };
  const blocked = coverage.blocked.reduce((sum, item) => sum + item.count, 0);
  const refused = (coverage.rejected ?? []).map((form) => `${form.screen} button "${form.button}" - ${form.error}${form.checks ? ` (checks of the source: ${form.checks})` : ''}`);
  const counts = (entries: Record<string, Counts>) =>
    Object.entries(entries)
      .slice(0, LISTED)
      .map(([name, { confirmed, unreached }]) => `${name} ${confirmed}/${unreached}`);
  const perScreen = [...counts(coverage.screens), ...(coverage.unplaced ? [`no screen 0/${coverage.unplaced}`] : [])];
  return [
    ...limitWarning(coverage.limit, project),
    coverage.percentage === null
      ? `Coverage cannot be calculated: ${coverage.unavailable}.`
      : `Coverage: ${coverage.percentage}% (${code.confirmed} of ${code.total} controls in the code were confirmed in the browser)`,
    `Code: ${code.total} = ${code.confirmed} confirmed + ${code.unreached} unreached + ${code.uncertain} uncertain`,
    `Browser: ${browser.total} = ${browser.confirmed} confirmed + ${browser.observed} observed only + ${browser.uncertain} uncertain`,
    `Per screen (confirmed/unreached): ${perScreen.join(', ')}`,
    `Per role (confirmed/unreached): ${counts(coverage.roles).join(', ')}`,
    ...list('Problems', coverage.problems),
    ...list('Warnings', coverage.warnings),
    ...list(
      'Confirmed, but not every value was seen',
      coverage.confirmed.flatMap((item) =>
        item.unseen ? [`${item.file}:${item.line} ${named(item)} - never seen: ${item.unseen.map((v) => `"${v}"`).join(', ')}`] : [],
      ),
    ),
    ...list('Forms that did not accept the values (give them in "values" of config.json)', refused),
    // What was not reached is named in full: it is what the reader has to act on.
    ...list('Unreached', coverage.unreached.map((item) => `${item.file}:${item.line} ${named(item)}${options(item.nameOptions)} - ${item.note ?? item.reason}`), Infinity),
    ...list(
      'Named in the code behind the same conditions, and never shown',
      (coverage.behind ?? []).map((item) => `${item.file}:${item.line} \`${item.condition}\`: ${item.names.map((name) => `"${name}"`).join(', ')}`),
      Infinity,
    ),
    ...list(
      'Exists, but no way to it was found (seen only when a state was forced; not counted)',
      (coverage.forced ?? []).map((item) => `${item.id} ${named(item)} on ${item.screen} (${item.roles.join(', ')}) - ${item.state}${item.source ? `, ${item.source}` : ''}`),
    ),
    ...list(
      'Uncertain',
      coverage.uncertain.map((item) => `${item.side === 'code' ? `${item.file}:${item.line}` : item.id} ${named(item)} - ${item.reason}`),
    ),
    ...list('Observed only', coverage.observed.map((item) => `${item.id} ${named(item)}`)),
    ...list('Unreadable source', coverage.unreadable.map((item) => `${item.file} - ${item.reason}`)),
    ...list('Actions that failed', coverage.failures),
    `Exploration limit reached: ${coverage.limit.hit ?? 'none'}. Blocked requests: ${blocked}.`,
  ].join('\n');
}
