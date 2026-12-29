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

export function match(code: ScanControl[], seen: ExploredControl[], imports: Record<string, string[]> = {}): Matches {
  const result: Matches = { code: new Map(code.map((s) => [s, { status: 'unmatched' }])), browser: new Map() };
  // A message is only shown, and what is written inside a dialog is never seen outside one.
  const possible = (site: ScanControl, control: ExploredControl) =>
    !!site.message === !!control.message && !(site.layered && control.layer === null);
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

  // 0. The same data-guide, which the app gives to say which control this is.
  const marked = free();
  for (const [guide, sites] of Map.groupBy(open().filter((s) => s.guide), (s) => s.guide!)) {
    const found = marked.find((o) => o.guide && o.id === guide);
    if (!found) continue;
    for (const site of sites) {
      result.code.set(site, { status: 'confirmed', ids: [guide] });
      claim(found, site);
    }
  }

  // 1. The same kind and name.
  const before = free();
  for (const sites of groupBy(open().filter((s) => s.name !== null), (s) => normalise(s.name!))) {
    const { kind, name } = sites[0]!;
    // A control marked with another data-guide is another control.
    const other = (o: ExploredControl) => o.guide && sites.every((s) => s.guide && s.guide !== o.id);
    const found = before.filter(
      (o) => o.kind === kind && !other(o) && sites.some((s) => possible(s, o)) && o.samples.some((sample) => normalise(sample) === normalise(name!)),
    );
    if (found.length) settle(sites, found);
  }

  // 2. A changing name that fits the text around the changing part, or one of its known values.
  const unnamed = free();
  const fits = (site: ScanControl, sample: string) =>
    // What is stuck to the end of a word, such as a count or an arrow, may also be empty.
    (site.namePattern !== undefined && new RegExp(site.namePattern.replace(/(?<=[^ ])\.\+\$$/, '.*$'), 'u').test(normalise(sample))) ||
    (site.nameOptions?.some((option) => normalise(option) === normalise(sample)) ?? false);
  for (const sites of groupBy(open().filter((s) => s.namePattern ?? s.nameOptions), (s) => s.namePattern ?? s.nameOptions!.join('|'))) {
    const found = unnamed.filter(
      (o) => o.kind === sites[0]!.kind && sites.some((s) => possible(s, o)) && o.samples.some((sample) => fits(sites[0]!, sample)),
    );
    if (found.length) settle(sites, found);
  }

  // The screens a file's controls show on: where others of it were seen, or else where those of the
  // files that bring it in were. Nothing is known about a file when there is neither.
  const screensOf = (file: string, visited = new Set<string>()): string[] => {
    if (visited.has(file)) return [];
    visited.add(file);
    const own = seen.filter((o) => result.browser.get(o.id)?.sites.some((site) => site.file === file));
    if (own.length) return own.flatMap((o) => [o.screen, ...(o.alsoOn ?? [])]);
    return Object.entries(imports).flatMap(([from, parts]) => (parts.includes(file) ? screensOf(from, visited) : []));
  };
  const onItsScreen = (site: ScanControl, control: ExploredControl) => {
    const screens = screensOf(site.file);
    return !screens.length || [control.screen, ...(control.alsoOn ?? [])].some((screen) => screens.includes(screen));
  };

  // 3. By structure: the only changing control of a kind against the only unexplained one.
  const structural = (hidden: ScanControl[], fitting: (site: ScanControl, control: ExploredControl) => boolean) => {
    const rest = free();
    for (const sites of groupBy(hidden, (s) => (s.repeated ? 'repeated' : 'single'))) {
      const [site] = sites;
      const candidates = rest.filter(
        (o) => o.kind === site!.kind && !result.browser.get(o.id)?.sites.length && sites.some((s) => possible(s, o) && onItsScreen(s, o)) && fitting(site!, o),
      );
      if (!candidates.length) continue;
      const ids = candidates.map((o) => o.id);
      const alone = sites.length === 1 && candidates.length === 1 && hidden.filter((s) => s.kind === site!.kind).length === 1;
      if (alone) {
        result.code.set(site!, { status: 'confirmed', ids });
        claim(candidates[0]!, site!);
        continue;
      }
      // Where each may be is settled before anything is claimed, which changes what is known.
      const near = sites.map((item) => ({ item, found: candidates.filter((o) => onItsScreen(item, o)) }));
      for (const { item, found } of near) {
        if (!found.length) continue;
        const why = item.nameExpression === undefined ? 'no name was found for it in the source' : 'its name is computed';
        result.code.set(item, { status: 'uncertain', ids: found.map((o) => o.id), reason: `${why}, so it cannot be told which control it is` });
      }
      for (const control of candidates) {
        const meant = near.filter(({ found }) => found.includes(control)).map(({ item }) => item);
        if (meant.length && !result.browser.has(control.id)) result.browser.set(control.id, { sites: [], doubt: `may be the control at ${meant.map(where).join(' or ')}` });
      }
    }
  };
  const nameless = () => open().filter((s) => s.name === null && !s.namePattern && !s.nameOptions);
  const written = () => nameless().filter((s) => s.nameExpression === undefined);
  // A control written without any name has none, which narrows it down; a computed name can be
  // anything. One seen with names that change is a computed one before it is a nameless one.
  structural(written(), (_, control) => control.samples.length === 0);
  structural(nameless().filter((s) => s.nameExpression !== undefined), () => true);
  structural(written(), (_, control) => control.name === null);

  // A field whose type is set while running reads as text in the code and shows as a date, or the
  // other way round. With one of each under that name, they are the same field.
  const TYPED = new Set(['textbox', 'date']);
  for (const site of open()) {
    if (!TYPED.has(site.kind) || site.name === null) continue;
    const sameName = (name: string) => normalise(name) === normalise(site.name!);
    const sites = open().filter((s) => TYPED.has(s.kind) && s.name !== null && sameName(s.name));
    const found = free().filter((o) => TYPED.has(o.kind) && o.samples.some(sameName));
    if (sites.length !== 1 || found.length !== 1 || found[0]!.kind === site.kind) continue;
    result.code.set(site, { status: 'confirmed', ids: [found[0]!.id] });
    claim(found[0]!, site);
  }

  // 4. The same name but another kind is worth pointing out, not trusting.
  for (const site of open()) {
    const named = (sample: string) => (site.name === null ? fits(site, sample) : normalise(sample) === normalise(site.name));
    const unexplained = seen.filter(
      (o) => o.kind !== site.kind && !result.browser.get(o.id)?.sites.length && possible(site, o) && o.samples.some(named),
    );
    if (!unexplained.length) continue;
    result.code.set(site, { status: 'uncertain', ids: unexplained.map((o) => o.id), reason: `seen with this name as a ${unexplained[0]!.kind}` });
    for (const control of unexplained) result.browser.set(control.id, { sites: [], doubt: `written as a ${site.kind} at ${where(site)}` });
  }
  return result;
}
