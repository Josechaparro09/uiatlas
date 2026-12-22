// Compares what the code says with what the browser showed, and writes the map.
import type { Project } from '../config.ts';
import type { ExploreResult } from '../explore/index.ts';
import { normalise } from '../kinds.ts';
import type { Control, Screen } from '../schema.ts';
import type { ScanControl, ScanResult } from '../scan/index.ts';
import { match } from './match.ts';

export interface CodeEntry {
  file: string;
  line: number;
  kind: Control['kind'];
  name: string | null;
  nameExpression?: string;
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
  unreached: (CodeEntry & { reason: string; origin: 'inferred' })[];
  uncertain: ((({ side: 'code'; ids: string[] } & CodeEntry) | ({ side: 'browser' } & BrowserEntry)) & { reason: string })[];
  unreadable: ScanResult['unreadable'];
  limit: ExploreResult['limit'];
  blocked: ExploreResult['blocked'];
  failures: string[];
}

export interface Report {
  screens: Screen[];
  coverage: Coverage;
  summary: string;
}

export function report(project: Project, scanned: ScanResult, explored: ExploreResult): Report {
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
    blocked: explored.blocked,
    failures: explored.failures,
  };

  const entry = ({ file, line, kind, name, nameExpression }: ScanControl): CodeEntry => ({
    file,
    line,
    kind,
    name,
    ...(nameExpression ? { nameExpression } : {}),
  });
  for (const control of scanned.controls) {
    const verdict = matches.code.get(control)!;
    if (verdict.status === 'confirmed') {
      const names = new Set(explored.controls.filter((c) => verdict.ids.includes(c.id)).flatMap((c) => c.samples.map(normalise)));
      const unseen = (control.nameOptions ?? []).filter((option) => !names.has(normalise(option)));
      coverage.confirmed.push({ ...entry(control), ids: verdict.ids, ...(unseen.length ? { unseen } : {}) });
    } else if (verdict.status === 'uncertain') {
      coverage.uncertain.push({ side: 'code', ...entry(control), ids: verdict.ids, reason: verdict.reason });
    } else coverage.unreached.push({ ...entry(control), reason: whyUnreached(control, explored), origin: 'inferred' });
  }
  coverage.totals.code.confirmed = coverage.confirmed.length;
  coverage.totals.code.unreached = coverage.unreached.length;
  coverage.totals.code.uncertain = coverage.uncertain.length;

  const screens = explored.screens.map((screen): Screen => ({ version: '1', ...screen, controls: [] }));
  for (const control of explored.controls) {
    const { id, kind, name, roles, reach, locator } = control;
    const found = matches.browser.get(id);
    const browser = { id, kind, name, roles };
    const confirmed = !!found?.sites.length;
    if (confirmed) coverage.totals.browser.confirmed++;
    else if (found?.doubt) {
      coverage.totals.browser.uncertain++;
      coverage.uncertain.push({ side: 'browser', ...browser, reason: found.doubt });
    } else {
      coverage.totals.browser.observed++;
      coverage.observed.push(browser);
    }
    const site = found?.sites[0];
    screens.find((screen) => screen.id === control.screen)!.controls.push({
      ...browser,
      origin: confirmed ? 'confirmed' : 'observed',
      ...(reach ? { reach } : {}),
      ...(locator ? { locator } : {}),
      ...(site ? { source: { file: site.file, line: site.line } } : {}),
    });
  }

  if (project.source.length === 0) coverage.unavailable = 'no "source" is given in config.json';
  else if (scanned.unreadable.length) coverage.unavailable = `${scanned.unreadable.length} source file(s) cannot be read`;
  else if (scanned.controls.length === 0) coverage.unavailable = 'no control was found in the source';
  else coverage.percentage = Math.floor((coverage.totals.code.confirmed / scanned.controls.length) * 100);

  return { screens, coverage, summary: summarise(coverage) };
}

function whyUnreached(control: ScanControl, explored: ExploreResult): string {
  if (!control.reachable) return 'module never imported';
  if (control.conditions.length) return `inside condition ${control.conditions.map((c) => `\`${c}\``).join(' and ')}`;
  if (explored.limit.hit) return `the exploration stopped at its ${explored.limit.hit} limit`;
  return 'unknown';
}

const LISTED = 20;

function summarise(coverage: Coverage): string {
  const { code, browser } = coverage.totals;
  const named = (item: { kind: string; name: string | null; nameExpression?: string }) =>
    `${item.kind} ${item.name !== null ? `"${item.name}"` : item.nameExpression ? `{${item.nameExpression}}` : '(no name)'}`;
  const list = (title: string, lines: string[]) => {
    if (!lines.length) return [];
    const more = lines.length > LISTED ? [`  ... ${lines.length - LISTED} more in coverage.json`] : [];
    return [`${title}:`, ...lines.slice(0, LISTED).map((line) => `  ${line}`), ...more];
  };
  const blocked = coverage.blocked.reduce((sum, item) => sum + item.count, 0);
  return [
    coverage.percentage === null
      ? `Coverage cannot be calculated: ${coverage.unavailable}.`
      : `Coverage: ${coverage.percentage}% (${code.confirmed} of ${code.total} controls in the code were confirmed in the browser)`,
    `Code: ${code.total} = ${code.confirmed} confirmed + ${code.unreached} unreached + ${code.uncertain} uncertain`,
    `Browser: ${browser.total} = ${browser.confirmed} confirmed + ${browser.observed} observed only + ${browser.uncertain} uncertain`,
    ...list(
      'Confirmed, but not every value was seen',
      coverage.confirmed.flatMap((item) =>
        item.unseen ? [`${item.file}:${item.line} ${named(item)} - never seen: ${item.unseen.map((v) => `"${v}"`).join(', ')}`] : [],
      ),
    ),
    ...list('Unreached', coverage.unreached.map((item) => `${item.file}:${item.line} ${named(item)} - ${item.reason}`)),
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
