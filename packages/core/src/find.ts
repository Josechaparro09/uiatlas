// Looks up flows and controls by words. No network and no AI: the same words give the same answer.
import { expectText, label, listed, reachText, stepText, targetOf, type Controls } from './describe.ts';
import { readForced, readMap } from './map-files.ts';
import type { Control, Flow } from './schema.ts';

export interface FoundFlow {
  id: string;
  goal: string;
  role: string;
  status: Flow['status'];
  changesData: boolean;
  start: string;
  steps: string[];
  expect: string;
  // The other places where the result must show.
  checks?: string[];
}

export interface FoundControl {
  id: string;
  kind: Control['kind'];
  name: string | null;
  description?: string;
  screen: string;
  alsoOn?: string[];
  roles: string[];
  reach?: string;
}

export interface FindResult {
  query: string;
  flows: FoundFlow[];
  controls: FoundControl[];
  // Seen only when a state was forced, so there is no way to say how to get there.
  forced?: { id: string; kind: string; name: string; screen: string }[];
  // Nothing had enough of the words, so these share only some of them.
  partial?: boolean;
  // Map files that could not be read.
  skipped: number;
}

const FLOWS = 5;
const CONTROLS = 10;

const STOP_WORDS = new Set(
  (
    'a an and are at be by can could do does for from how i in into is it me my of on or our please should the there this to ' +
    'want we what where which with you your ' +
    'al como con cual de del donde el en es esta este hacer hago la las lo los me mi para por puedo que quiero se su un una unas unos y o'
  ).split(' '),
);

// Folds case, accents, plurals and verb endings, so that "Creating users" meets "create user".
function stem(word: string): string {
  let result = word;
  if (result.length > 5) result = result.replace(/(ing|ed)$/, '');
  if (result.length > 3 && !result.endsWith('ss')) result = result.replace(/s$/, '');
  if (result.length > 3) result = result.replace(/e$/, '').replace(/y$/, 'i');
  return result;
}

function words(text: string): string[] {
  const plain = text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return plain.split(/[^\p{L}\p{N}]+/u).filter((word) => word && !STOP_WORDS.has(word)).map(stem);
}

// The best candidates that share at least `needed` words with the query.
function rank<T extends { id: string }>(items: T[], query: string[], needed: number, fields: (item: T) => [string, string], named = false): T[] {
  return items
    .map((item) => {
      const [main, rest] = fields(item).map((text) => new Set(words(text))) as [Set<string>, Set<string>];
      const matched = query.filter((word) => main.has(word) || rest.has(word));
      const score = matched.length * 10 + matched.filter((word) => main.has(word)).length;
      return { item, matched: named && !query.some((word) => main.has(word)) ? 0 : matched.length, score };
    })
    .filter(({ matched }) => matched > 0 && matched >= needed)
    .sort((a, b) => b.score - a.score || (a.item.id < b.item.id ? -1 : 1))
    .map(({ item }) => item);
}

export async function find(dir: string, query: string, options: { role?: string } = {}): Promise<FindResult> {
  const map = await readMap(dir);
  const { role } = options;
  const controls: Controls = new Map(map.screens.flatMap((screen) => screen.controls.map((control) => [control.id, control])));
  const screenOf = new Map(map.screens.flatMap((screen) => screen.controls.map((control) => [control.id, screen])));
  const terms = [...new Set(words(query))];

  const used = (flow: Flow) => [...flow.steps.flatMap((step) => targetOf(step) ?? []), ...(flow.expect.visible ? [flow.expect.visible] : [])];
  const usable = (flow: Flow) => !role || flow.role === role || used(flow).every((id) => controls.get(id)?.roles.includes(role));
  const flows = map.flows.flatMap(({ value }) => (value && usable(value) ? [value] : []));
  // What the steps type and choose and what the screen then shows are words of the flow too.
  const said = (flow: Flow) => [
    ...flow.steps.flatMap((step) => ['row' in step ? step.row : undefined, 'option' in step ? step.option : undefined, step.instruction]),
    ...[flow.expect, ...(flow.checks ?? []).map((check) => check.expect)].flatMap(({ text, gone, still, row }) => [
      ...listed(text),
      ...listed(gone),
      ...listed(still),
      row,
    ]),
  ];
  const flowFields = (flow: Flow): [string, string] => [
    `${flow.goal} ${flow.id}`,
    [...used(flow).map((id) => label(controls, id)), ...said(flow)].join(' '),
  ];
  const candidates = [...controls.values()].filter((control) => !role || control.roles.includes(role));
  const controlFields = (control: Control): [string, string] => [
    `${control.name ?? control.pattern ?? ''} ${(control.aliases ?? []).join(' ')} ${control.description ?? ''}`,
    `${control.id} ${screenOf.get(control.id)!.title}`,
  ];
  // A flow is a whole answer, so most of the words must be in it; a control is only a lead.
  let bestFlows = rank(flows, terms, Math.ceil(terms.length * 0.6), flowFields);
  let bestControls = rank(candidates, terms, Math.ceil(terms.length / 2), controlFields, true);
  const partial = !bestFlows.length && !bestControls.length;
  if (partial) {
    bestFlows = rank(flows, terms, 1, flowFields);
    bestControls = rank(candidates, terms, 1, controlFields);
  }
  bestFlows = bestFlows.slice(0, FLOWS);
  bestControls = bestControls.slice(0, CONTROLS);

  const known = new Set([...controls.values()].map((control) => control.name?.toLowerCase()));
  const forced = (await readForced(dir)).filter(
    (control) => (!role || control.roles.includes(role)) && !known.has(control.name.toLowerCase()) && words(control.name).some((word) => terms.includes(word)),
  );
  return {
    ...(forced.length ? { forced: forced.slice(0, CONTROLS).map(({ id, kind, name, screen }) => ({ id, kind, name, screen })) } : {}),
    query,
    flows: bestFlows.map((flow) => ({
      id: flow.id,
      goal: flow.goal,
      role: flow.role,
      status: flow.status,
      changesData: flow.steps.some((step) => 'effect' in step && step.effect === 'write'),
      start: flow.start,
      steps: flow.steps.map((step, index) => {
        const writes = 'effect' in step && step.effect === 'write' ? ' - changes data' : '';
        return `${index + 1}. ${stepText(step, controls)}${writes}`;
      }),
      expect: expectText(flow.expect, controls),
      ...(flow.checks ? { checks: flow.checks.map((check) => `on ${check.goto}, ${expectText(check.expect, controls)}`) } : {}),
    })),
    controls: bestControls.map(({ id, kind, name, pattern, description, roles, reach, alsoOn }) => ({
      id,
      kind,
      name: name ?? pattern ?? null,
      ...(description ? { description } : {}),
      screen: screenOf.get(id)!.id,
      ...(alsoOn ? { alsoOn } : {}),
      roles,
      ...(reach ? { reach: reachText(reach, controls) } : {}),
    })),
    ...(partial && (bestFlows.length || bestControls.length) ? { partial: true } : {}),
    skipped: new Set([...map.screenProblems, ...map.flowProblems].map((problem) => problem.file)).size,
  };
}

export function formatFind({ query, flows, controls, skipped, partial, forced = [] }: FindResult): string {
  const lines: string[] = [];
  if (partial) lines.push(`Only partial matches for "${query}", best first.`);
  if (!flows.length && !controls.length) lines.push(`nothing matches "${query}"`);
  if (flows.length) lines.push('Flows:');
  for (const flow of flows) {
    const marks = [flow.status === 'draft' ? 'draft' : null, flow.changesData ? 'changes data' : null].filter(Boolean);
    const marked = marks.length ? ` [${marks.join(', ')}]` : '';
    lines.push(`${flow.id}${marked} ${flow.goal} (role ${flow.role}, start ${flow.start})`);
    lines.push(...flow.steps.map((step) => `  ${step}`), `  Expected: ${flow.expect}`);
    lines.push(...(flow.checks ?? []).map((check) => `  Also checked: ${check}`));
  }
  if (controls.length) lines.push('Controls:');
  for (const control of controls) {
    const name = control.name !== null ? `"${control.name}"` : (control.description ?? '(no name)');
    const reach = control.reach ? `: ${control.reach}` : '';
    lines.push(`${control.id} ${control.kind} ${name} on ${[control.screen, ...(control.alsoOn ?? [])].join(', ')} (${control.roles.join(', ')})${reach}`);
  }
  if (forced.length) lines.push('Exists, but no way to it was found (do not use in a flow):');
  for (const control of forced) lines.push(`${control.id} ${control.kind} "${control.name}" on ${control.screen}`);
  if (skipped) lines.push(`${skipped} map file(s) could not be read; run "uiatlas validate".`);
  return lines.join('\n');
}
