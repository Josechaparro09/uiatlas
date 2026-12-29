// A random wizard per seed, its rules drawn from the bank: some checked in the browser by code that
// is in the app's source, some only on the server; with messages inline, vague, in a toast or none.
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { HELPERS, RULES, type Kind, type Rule } from './rules.ts';

type Shown = 'inline' | 'invalid' | 'vague' | 'toast' | 'silent';

interface Field {
  key: string;
  kind: Kind;
  label: string;
  check: string;
  says: string;
  side: 'client' | 'server';
  shown: Shown;
  step: number;
  required: boolean;
  options?: string[];
  // The field whose value says which options this one has, and empties it on change.
  parent?: string;
  figure?: string;
  hint?: string;
  inputMode?: string;
}

export interface Wizard {
  seed: number;
  spanish: boolean;
  steps: number;
  fields: Field[];
}

export function wizard(seed: number): Wizard {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  const spanish = random() < 0.5;
  const steps = 1 + Math.floor(random() * 4);
  const taken = new Set<string>();
  const labels = new Set<string>();
  const fields: Field[] = [];
  for (let step = 0; step < steps; step++) {
    const length = 1 + Math.floor(random() * 4);
    for (let at = 0; at < length; at++) {
      let rule: Rule;
      do rule = pick(RULES);
      while ([rule, rule.with].some((item) => item && (taken.has(item.key) || labels.has(spanish ? item.es : item.en))));
      const side = random() < 0.25 ? 'server' : 'client';
      const wanted = pick<Shown>(['inline', 'inline', 'inline', 'invalid', 'invalid', 'invalid', 'vague', 'vague', 'toast', 'toast', 'silent', 'silent']);
      const shown: Shown = (wanted === 'vague' || wanted === 'silent') && !rule.plain ? 'invalid' : wanted;
      const required = random() < 0.4;
      const add = (item: NonNullable<Rule['with']> | Rule, extra: Partial<Field>) => {
        taken.add(item.key);
        labels.add(spanish ? item.es : item.en);
        fields.push({ key: item.key, kind: item.kind, label: spanish ? item.es : item.en, check: item.check, says: '', side, shown, step, required, ...('options' in item && item.options ? { options: item.options } : {}), ...extra });
      };
      if (rule.with) add(rule.with, { says: spanish ? rule.with.saysEs : rule.with.saysEn, shown: 'inline' });
      add(rule, {
        says: spanish ? rule.saysEs : rule.saysEn,
        ...(rule.with?.kind === 'select' ? { parent: rule.with.key } : {}),
        ...(rule.figure ? { figure: `${spanish ? rule.figure.es : rule.figure.en}: $ ${rule.figure.value.toLocaleString(spanish ? 'es-CO' : 'en-US')}` } : {}),
        ...(rule.hint ? { hint: rule.hint } : {}),
        ...(rule.inputMode ? { inputMode: rule.inputMode } : {}),
      });
    }
  }
  return { seed, spanish, steps, fields };
}

// The checks of the browser, as an app writes them: by name, on the values of the form.
function checks(spec: Wizard) {
  const lines = spec.fields
    .filter((field) => field.side === 'client')
    .map((field) => `  ${field.key}: (v) => ((${field.check.replace(/\bx\b/g, `v.${field.key}`)}) ? null : ${JSON.stringify(field.says)}),`);
  return `${HELPERS}\nexport const day = (from) => new Date(today() + from * DAY).toISOString().slice(0, 10);\nexport const checks = {\n${lines.join('\n')}\n};\n`;
}

function page(spec: Wizard) {
  const hidden = spec.fields.map(({ check, says, side, ...field }) => ({ ...field, says, client: side === 'client' }));
  return `<!doctype html><html lang="${spec.spanish ? 'es' : 'en'}"><head><meta charset="utf-8"><title>Form</title></head><body>
<main><h1>Request</h1><div id="app"></div></main>
<script type="module">
import { checks } from '/checks.js';
const fields = ${JSON.stringify(hidden)};
const steps = ${spec.steps};
const es = ${spec.spanish};
const values = {};
let step = 0;
const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) if (value !== undefined) node.setAttribute(name, value);
  node.append(...children);
  return node;
};
const fill = (select, names) => select.replaceChildren(el('option', { value: '' }, es ? 'Elija…' : 'Choose…'), ...names.map((name) => el('option', { value: name }, name)));
const offered = (field) => (field.parent ? (values[field.parent] ? [values[field.parent] + ' 1', values[field.parent] + ' 2'] : []) : field.options);
function control(field) {
  const id = field.key;
  const box = el('div', { class: 'field' });
  const mark = field.required ? ' *' : '';
  const changed = (value) => {
    values[id] = value;
    for (const child of fields.filter((other) => other.parent === id)) {
      values[child.key] = '';
      const node = document.getElementById(child.key);
      if (node) fill(node, offered(child));
    }
  };
  if (field.figure) box.append(el('p', {}, field.figure));
  if (field.kind === 'checkbox') {
    const input = el('input', { type: 'checkbox', id, name: id });
    input.checked = values[id] === true;
    input.onchange = () => changed(input.checked);
    values[id] ??= false;
    box.append(el('label', {}, input, ' ' + field.label + mark));
  } else if (field.kind === 'radio') {
    const set = el('fieldset', { id }, el('legend', {}, field.label + mark));
    for (const option of field.options) {
      const input = el('input', { type: 'radio', name: id, value: option });
      input.checked = values[id] === option;
      input.onchange = () => changed(option);
      set.append(el('label', {}, input, ' ' + option));
    }
    values[id] ??= '';
    box.append(set);
  } else {
    const tag = field.kind === 'textarea' ? 'textarea' : field.kind === 'select' ? 'select' : 'input';
    const type = tag !== 'input' ? undefined : field.kind === 'datetext' ? 'text' : field.kind;
    const input = el(tag, { id, name: id, type, placeholder: field.hint, inputmode: field.inputMode, step: type === 'number' ? 'any' : undefined });
    if (field.kind === 'select') fill(input, offered(field));
    input.value = values[id] ?? '';
    values[id] ??= '';
    input.oninput = input.onchange = () => values[id] !== input.value && changed(input.value);
    box.append(el('label', { for: id }, field.label + mark), ' ', input);
  }
  box.append(el('p', { class: 'error', id: id + '-error' }));
  return box;
}
function draw() {
  const app = document.getElementById('app');
  if (step === steps) {
    const again = el('button', { type: 'button' }, 'Start over');
    app.replaceChildren(el('p', {}, 'Request sent'), again);
    return;
  }
  const last = step === steps - 1;
  const form = el('form', { novalidate: '' }, el('h2', {}, (es ? 'Paso ' : 'Step ') + (step + 1)));
  form.append(...fields.filter((field) => field.step === step).map(control));
  form.append(el('button', { type: 'submit' }, last ? (es ? 'Enviar' : 'Submit') : es ? 'Siguiente' : 'Next'));
  form.onsubmit = (event) => { event.preventDefault(); send(); };
  app.replaceChildren(form);
}
function complain(wrong) {
  document.querySelector('h1').textContent = 'failing: ' + wrong.join(',');
  document.querySelector('[role=alert]')?.remove();
  const toasts = [];
  for (const field of fields.filter((field) => field.step === step)) {
    const failed = wrong.includes(field.key);
    const inline = ['inline', 'invalid', 'vague'].includes(field.shown);
    document.getElementById(field.key + '-error').textContent = failed && inline ? (field.shown === 'vague' ? (es ? 'Dato no válido' : 'Invalid value') : field.says) : '';
    const node = document.getElementById(field.key);
    if (field.shown === 'invalid') node?.setAttribute('aria-invalid', String(failed));
    if (failed && field.shown === 'toast') toasts.push(field.says);
  }
  if (toasts.length) document.body.append(el('div', { role: 'alert' }, ...toasts.map((text) => el('p', {}, text))));
}
async function send() {
  const mine = fields.filter((field) => field.step === step);
  let wrong = mine.filter((field) => field.client && checks[field.key](values) !== null).map((field) => field.key);
  // As an app does, nothing is sent while the browser's own checks fail.
  if (!wrong.length && mine.some((field) => !field.client)) {
    const answer = await fetch('/check', { method: 'POST', body: JSON.stringify({ step, values }) });
    wrong = (await answer.json()).wrong;
  }
  if (wrong.length) return complain(wrong);
  document.querySelector('[role=alert]')?.remove();
  document.querySelector('h1').textContent = 'Request';
  step++;
  draw();
}
draw();
</script></body></html>`;
}

// Serves the wizard; its source, as a scan would read it, is written under "dir".
export async function serveWizard(spec: Wizard, dir: string) {
  const source = checks(spec);
  await mkdir(join(dir, 'src'), { recursive: true });
  await mkdir(join(dir, 'none'), { recursive: true });
  await mkdir(join(dir, 'uiatlas'), { recursive: true });
  await writeFile(join(dir, 'src', 'checks.js'), source);
  const server = judge(spec);
  const html = page(spec);
  const http = createServer((request, response) => {
    if (request.method === 'POST') {
      let body = '';
      request.on('data', (part) => (body += part));
      request.on('end', () => {
        const { step, values } = JSON.parse(body);
        const wrong = server(step, values);
        response.writeHead(wrong.length ? 422 : 200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ wrong }));
      });
      return;
    }
    const code = request.url!.startsWith('/checks.js');
    response.writeHead(200, { 'content-type': code ? 'text/javascript' : 'text/html; charset=utf-8' });
    response.end(code ? source : html);
  });
  await new Promise<void>((done) => http.listen(0, '127.0.0.1', done));
  return {
    origin: `http://127.0.0.1:${(http.address() as { port: number }).port}`,
    close: () =>
      new Promise<void>((done) => {
        http.close(() => done());
        http.closeAllConnections();
      }),
  };
}

export const judged = (check: string) => new Function('x', 'v', `${HELPERS}\nreturn (${check});`) as (x: unknown, v: Record<string, unknown>) => boolean;

function judge(spec: Wizard) {
  return (step: number, values: Record<string, unknown>) =>
    spec.fields.filter((field) => field.step === step && field.side === 'server' && !judged(field.check)(values[field.key], values)).map((field) => field.key);
}
