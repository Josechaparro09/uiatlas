// Pairs the controls written in the code with the controls seen in the browser.
import type { ExploredControl } from '../explore/index.ts';
import { normalise } from '../kinds.ts';
import type { ScanControl } from '../scan/index.ts';

export type Verdict =
  | { status: 'confirmed'; ids: string[] }
  | { status: 'uncertain'; ids: string[]; reason: string }
  | { status: 'unmatched' };

export interface Matches {
  code: Map<ScanControl, Verdict>;
  // Browser control id -> the places in the code it stands for, and why that is in doubt.
  browser: Map<string, { sites: ScanControl[]; doubt?: string }>;
}

const where = (control: ScanControl) => `${control.file}:${control.line}`;

export function match(code: ScanControl[], seen: ExploredControl[]): Matches {
  const result: Matches = { code: new Map(code.map((s) => [s, { status: 'unmatched' }])), browser: new Map() };
  // Code that nothing loads cannot be what was seen.
  const open = () => code.filter((s) => s.reachable && result.code.get(s)!.status === 'unmatched');
  const free = () => seen.filter((o) => !result.browser.has(o.id));

  const claim = (control: ExploredControl, site: ScanControl) => {
    const entry = result.browser.get(control.id) ?? { sites: [] };
    entry.sites.push(site);
    delete entry.doubt;
    result.browser.set(control.id, entry);
  };

  // Several places in the code with one name can only all be confirmed if each was seen.
  const settle = (sites: ScanControl[], found: ExploredControl[]) => {
    const plain = sites.filter((s) => s.conditions.length === 0);
    const certain = found.length >= sites.length ? sites : plain.length <= found.length ? plain : [];
    const ids = found.map((o) => o.id);
    for (const site of sites) {
      const reason = `${sites.length} places in the code share this name but only ${found.length} ${found.length === 1 ? 'was' : 'were'} seen`;
      result.code.set(site, certain.includes(site) ? { status: 'confirmed', ids } : { status: 'uncertain', ids, reason });
    }
    for (const control of found) for (const site of certain.length ? certain : sites) claim(control, site);
  };

  const groupBy = (sites: ScanControl[], key: (s: ScanControl) => string) => Map.groupBy(sites, (s) => `${s.kind} ${key(s)}`).values();

  // 1. The same kind and name.
  const before = free();
  for (const sites of groupBy(open().filter((s) => s.name !== null), (s) => normalise(s.name!))) {
    const { kind, name } = sites[0]!;
    const found = before.filter((o) => o.kind === kind && o.samples.some((sample) => normalise(sample) === normalise(name!)));
    if (found.length) settle(sites, found);
  }

  // 2. A changing name that fits the text around the changing part, or one of its known values.
  const unnamed = free();
  const fits = (site: ScanControl, sample: string) =>
    (site.namePattern !== undefined && new RegExp(site.namePattern, 'u').test(normalise(sample))) ||
    (site.nameOptions?.some((option) => normalise(option) === normalise(sample)) ?? false);
  for (const sites of groupBy(open().filter((s) => s.namePattern ?? s.nameOptions), (s) => s.namePattern ?? s.nameOptions!.join('|'))) {
    const found = unnamed.filter((o) => o.kind === sites[0]!.kind && o.samples.some((sample) => fits(sites[0]!, sample)));
    if (found.length) settle(sites, found);
  }

  // 3. By structure: the only changing control of a kind against the only unexplained one.
  const structural = (hidden: ScanControl[], fitting: (site: ScanControl, control: ExploredControl) => boolean) => {
    const rest = free();
    for (const sites of groupBy(hidden, (s) => (s.repeated ? 'repeated' : 'single'))) {
      const [site] = sites;
      const candidates = rest.filter((o) => o.kind === site!.kind && !result.browser.get(o.id)?.sites.length && fitting(site!, o));
      if (!candidates.length) continue;
      const ids = candidates.map((o) => o.id);
      const alone = sites.length === 1 && candidates.length === 1 && hidden.filter((s) => s.kind === site!.kind).length === 1;
      if (alone) {
        result.code.set(site!, { status: 'confirmed', ids });
        claim(candidates[0]!, site!);
        continue;
      }
      for (const item of sites) {
        result.code.set(item, { status: 'uncertain', ids, reason: 'its name is computed, so it cannot be told which control it is' });
      }
      for (const control of candidates) {
        if (!result.browser.has(control.id)) result.browser.set(control.id, { sites: [], doubt: `may be the control at ${sites.map(where).join(' or ')}` });
      }
    }
  };
  const nameless = () => open().filter((s) => s.name === null && !s.namePattern && !s.nameOptions);
  // A control written without any name has none, which narrows it down; a computed name can be anything.
  structural(nameless().filter((s) => s.nameExpression === undefined), (_, control) => control.name === null);
  structural(nameless().filter((s) => s.nameExpression !== undefined), () => true);

  // 4. The same name but another kind is worth pointing out, not trusting.
  for (const site of open()) {
    const named = (sample: string) => (site.name === null ? fits(site, sample) : normalise(sample) === normalise(site.name));
    const unexplained = seen.filter(
      (o) => o.kind !== site.kind && !result.browser.get(o.id)?.sites.length && o.samples.some(named),
    );
    if (!unexplained.length) continue;
    result.code.set(site, { status: 'uncertain', ids: unexplained.map((o) => o.id), reason: `seen with this name as a ${unexplained[0]!.kind}` });
    for (const control of unexplained) result.browser.set(control.id, { sites: [], doubt: `written as a ${site.kind} at ${where(site)}` });
  }
  return result;
}
