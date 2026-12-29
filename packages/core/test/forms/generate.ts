// Random wizards as plain HTML pages, each from a seed, to cover structures of forms before an app
// shows them. A form passes when every named control of every step is in the map and the message
// shown after sending it was reached.

export interface Field {
  id: string;
  label: string;
  kind: Kind;
  labelling: Labelling;
  required: boolean;
  initial: Initial;
  dependency: Dependency;
  // Of radios and of the three kinds of select.
  options: string[];
  readonly: boolean;
}

export interface Spec {
  seed: number;
  container: Container;
  buttons: Position;
  cancel: 'first' | 'last';
  back: boolean;
  words: Words;
  incomplete: Incomplete;
  steplist: StepList;
  steps: { title: string; composition: Composition; fields: Field[] }[];
}

const CONTAINERS = ['form', 'section', 'dialog', 'drawer', 'fieldset', 'div'] as const;
const POSITIONS = ['inside', 'footer', 'header', 'sticky'] as const;
const WORDS = ['en', 'es', 'neutral'] as const;
const INCOMPLETE = ['disabled', 'fields', 'alert', 'nothing'] as const;
const STEPLISTS = ['none', 'text', 'buttons'] as const;
const KINDS = ['select', 'buttonlist', 'inputcombo', 'radios', 'drawnradios', 'checkbox', 'switch', 'text', 'number', 'date', 'calendar', 'textarea'] as const;
const COMPOSITIONS = ['single', 'mixed', 'selects', 'radios', 'checkboxes', 'review'] as const;
const LABELLINGS = ['for', 'wrap', 'aria-label', 'aria-labelledby', 'group'] as const;
const INITIALS = ['empty', 'prefilled', 'placeholder'] as const;
const DEPENDENCIES = ['none', 'enabled', 'appears', 'options'] as const;

type Container = (typeof CONTAINERS)[number];
type Position = (typeof POSITIONS)[number];
type Words = (typeof WORDS)[number];
type Incomplete = (typeof INCOMPLETE)[number];
type StepList = (typeof STEPLISTS)[number];
type Kind = (typeof KINDS)[number];
type Composition = (typeof COMPOSITIONS)[number];
type Labelling = (typeof LABELLINGS)[number];
type Initial = (typeof INITIALS)[number];
type Dependency = (typeof DEPENDENCIES)[number];

const BUTTONS: Record<Words, { next: string; send: string; back: string; cancel: string }> = {
  en: { next: 'Next', send: 'Submit', back: 'Back', cancel: 'Cancel' },
  es: { next: 'Siguiente', send: 'Enviar', back: 'Atrás', cancel: 'Cancelar' },
  neutral: { next: 'Go on', send: 'All good', back: 'Step back', cancel: 'Leave' },
};
export const OPENER = 'New request';
export const SENT = 'Request sent';

const NOUNS = ['Building', 'Floor', 'Tenant', 'Unit', 'Priority', 'Category', 'Vendor', 'Amount', 'Due date', 'Notes', 'Room', 'Budget', 'Owner', 'Method', 'Reason', 'Contact', 'Start', 'Channel', 'Level', 'Area'];
const TITLES = ['Details', 'Place', 'Schedule', 'Review'];
const SELECTS: Kind[] = ['select', 'buttonlist', 'inputcombo'];
const RADIOS: Kind[] = ['radios', 'drawnradios'];
const TICKS: Kind[] = ['checkbox', 'switch'];

export function generate(seed: number): Spec {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  const count = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));

  const container = pick(CONTAINERS);
  const modal = container === 'dialog' || container === 'drawer';
  const spec: Spec = {
    seed,
    container,
    // A bar outside the page cannot be used while a dialog covers it.
    buttons: pick(modal ? POSITIONS.filter((position) => position !== 'sticky') : POSITIONS),
    cancel: pick(['first', 'last'] as const),
    back: random() < 0.7,
    words: pick(WORDS),
    incomplete: pick(INCOMPLETE),
    steplist: pick(STEPLISTS),
    steps: [],
  };
  const steps = count(2, 4);
  const nouns = [...NOUNS].sort(() => random() - 0.5);
  let number = 0;
  for (let step = 0; step < steps; step++) {
    const composition = pick(step === 0 ? COMPOSITIONS.filter((item) => item !== 'review') : COMPOSITIONS);
    const single = pick(KINDS);
    const length = { single: 1, mixed: count(2, 4), selects: count(1, 3), radios: count(1, 2), checkboxes: count(1, 3), review: 0 }[composition];
    const fields: Field[] = [];
    for (let at = 0; at < length; at++) {
      const kind =
        composition === 'single' ? single : composition === 'selects' ? pick(SELECTS) : composition === 'radios' ? pick(RADIOS) : composition === 'checkboxes' ? pick(TICKS) : pick(KINDS);
      // The same name as a field of the step before, now and then.
      const before = spec.steps[step - 1]?.fields[at];
      const label = before && random() < 0.15 ? before.label : nouns[number % nouns.length]! + (number >= nouns.length ? ' 2' : '');
      number++;
      const labellings = RADIOS.includes(kind)
        ? (['group', 'aria-labelledby', 'aria-label'] as const)
        : TICKS.includes(kind)
          ? (['for', 'wrap', 'aria-label', 'aria-labelledby'] as const)
          : LABELLINGS;
      const previous = fields[at - 1];
      let dependency: Dependency = previous && random() < 0.3 ? pick(['enabled', 'appears', 'options'] as const) : 'none';
      if (dependency === 'options' && !(SELECTS.includes(kind) && SELECTS.includes(previous!.kind))) dependency = 'enabled';
      // A field that waits for another needs one that is sure to get a value.
      if (dependency !== 'none' && !previous!.required) dependency = 'none';
      fields.push({
        id: `f${number}`,
        label,
        kind,
        labelling: pick(labellings),
        // Switches, and all but the first box of a list, may be left alone.
        required: kind === 'switch' ? false : kind === 'checkbox' ? !fields.some((field) => field.kind === 'checkbox') : true,
        initial: pick(INITIALS),
        dependency,
        options: [`${label} one`, `${label} two`, `${label} three`],
        readonly: kind === 'calendar' && random() < 0.3,
      });
    }
    spec.steps.push({ title: TITLES[step]!, composition, fields });
  }
  return spec;
}

// What must be in the map. A field labelled by its group alone has no name of its own.
export function expected(spec: Spec): string[] {
  const words = BUTTONS[spec.words];
  const names = new Set<string>([SENT, words.send, words.cancel]);
  if (spec.steps.length > 1) names.add(words.next);
  if (spec.back && spec.steps.length > 1) names.add(words.back);
  if (spec.container === 'dialog' || spec.container === 'drawer') names.add(OPENER);
  if (spec.steplist === 'buttons') spec.steps.forEach((step) => names.add(step.title));
  for (const step of spec.steps) {
    for (const field of step.fields) {
      if (RADIOS.includes(field.kind)) field.options.forEach((option) => names.add(option));
      else if (field.labelling !== 'group') names.add(field.label);
    }
  }
  return [...names];
}

export function dimensions(spec: Spec): [string, string][] {
  const fields = spec.steps.flatMap((step) => step.fields);
  const all = (name: string, values: string[]) => [...new Set(values)].map((value) => [name, value] as [string, string]);
  const repeated = spec.steps.some((step, at) => step.fields.some((field) => spec.steps[at - 1]?.fields.some((other) => other.label === field.label)));
  return [
    ['container', spec.container],
    ['buttons', spec.buttons],
    ['cancel', spec.cancel],
    ['back', String(spec.back)],
    ['words', spec.words],
    ['incomplete', spec.incomplete],
    ['steplist', spec.steplist],
    ['same names', String(repeated)],
    ...all('kind', fields.map((field) => field.kind)),
    ...all('step', spec.steps.map((step) => step.composition)),
    ...all('labelling', fields.map((field) => field.labelling)),
    ...all('initial', fields.map((field) => field.initial)),
    ...all('dependency', fields.map((field) => field.dependency)),
  ];
}

// The page draws itself from the spec, so this is the whole app.
function app(spec: Spec, words: (typeof BUTTONS)[Words], opener: string, sent: string) {
  const modal = spec.container === 'dialog' || spec.container === 'drawer';
  const el = (tag: string, attrs: Record<string, any> = {}, ...children: any[]): any => {
    const node: any = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs)) {
      if (name.startsWith('on')) node[name] = value;
      else if (value !== false && value !== undefined) node.setAttribute(name, value === true ? '' : value);
    }
    node.append(...children.filter((child) => child !== null && child !== undefined));
    return node;
  };
  const main = document.querySelector('main')!;
  const status = el('p', { role: 'status' });
  let values: Record<string, any> = {};
  let step = 0;
  let root: any = null;
  let next: any = null;
  let fieldsBox: any = null;
  let shown: (() => void)[] = [];

  const reset = () => {
    values = {};
    step = 0;
    for (const item of spec.steps) {
      for (const field of item.fields) {
        const radios = field.kind === 'radios' || field.kind === 'drawnradios';
        const tick = field.kind === 'checkbox' || field.kind === 'switch';
        const valid = tick ? true : radios || field.kind === 'select' || field.kind === 'buttonlist' || field.kind === 'inputcombo' ? field.options[1] : field.kind === 'number' ? '4' : field.kind === 'date' || field.kind === 'calendar' ? '2027-03-15' : `Kept ${field.label}`;
        values[field.id] = field.initial === 'prefilled' && field.dependency === 'none' ? valid : tick ? false : '';
      }
    }
  };
  const valid = (field: any) => {
    const value = values[field.id];
    if (!field.required) return true;
    if (field.kind === 'number') return Number(value) > 0;
    if (field.kind === 'date' || field.kind === 'calendar') return /^\d{4}-\d{2}-\d{2}$/.test(value);
    return field.kind === 'checkbox' ? value === true : value !== '';
  };
  const complete = () => spec.steps[step]!.fields.every(valid);
  const refresh = () => {
    if (next && spec.incomplete === 'disabled') next.disabled = !complete();
    shown.forEach((update) => update());
  };
  const set = (field: any, value: any) => {
    if (values[field.id] === value) return;
    values[field.id] = value;
    // What depends on it starts again.
    const fields = spec.steps[step]!.fields;
    const after = fields[fields.indexOf(field) + 1];
    if (after?.dependency === 'options') values[after.id] = '';
    refresh();
  };

  // A popup that closes on Escape and on a click elsewhere.
  let closers: (() => void)[] = [];
  const closeAll = () => closers.splice(0).forEach((close) => close());
  document.addEventListener('mousedown', (event: any) => {
    if (!event.target.closest('.pop, .holds-pop')) closeAll();
  });
  document.addEventListener('keydown', (event: any) => {
    if (event.key === 'Escape' && closers.length) {
      event.stopPropagation();
      closeAll();
    }
  }, true);

  const optionsOf = (field: any) => {
    const fields = spec.steps[step]!.fields;
    const before = fields[fields.indexOf(field) - 1];
    return field.dependency === 'options' ? field.options.map((option: string) => `${option} of ${values[before!.id] || 'none'}`) : field.options;
  };
  const listbox = (holder: any, field: any, filter: string, choose: (option: string) => void) => {
    closeAll();
    const list = el('ul', { role: 'listbox', id: `list-${field.id}`, class: 'pop' });
    for (const option of optionsOf(field).filter((item: string) => item.toLowerCase().includes(filter.toLowerCase()))) {
      list.append(el('li', { role: 'option', onclick: () => (closeAll(), choose(option)) }, option));
    }
    holder.append(list);
  };

  // The element that holds the value, named as the spec says.
  const named = (field: any, control: any, holder: any) => {
    const labelId = `label-${field.id}`;
    control.id = field.id;
    if (field.labelling === 'for') return holder.append(el('label', { for: field.id }, field.label), ' ', control);
    if (field.labelling === 'wrap') return holder.append(el('label', {}, `${field.label} `, control));
    if (field.labelling === 'aria-label') {
      control.setAttribute('aria-label', field.label);
      return holder.append(el('span', { 'aria-hidden': 'true' }, field.label), ' ', control);
    }
    if (field.labelling === 'aria-labelledby') {
      control.setAttribute('aria-labelledby', labelId);
      return holder.append(el('span', { id: labelId }, field.label), ' ', control);
    }
    holder.append(el('div', { role: 'group', 'aria-labelledby': labelId }, el('span', { id: labelId }, field.label), ' ', control));
  };

  const draw = (field: any, host: any) => {
    const holder = el('div', { class: 'field holds-pop' });
    const value = () => values[field.id];
    const set_ = (to: any) => set(field, to);
    let control: any;
    let update = () => {};
    const placeholder = field.initial === 'placeholder';
    if (field.kind === 'text' || field.kind === 'number' || field.kind === 'date' || field.kind === 'calendar' || field.kind === 'textarea') {
      const typed = field.kind === 'number' ? 'number' : field.kind === 'date' && field.id.length % 2 === 0 ? 'date' : 'text';
      const sample = field.kind === 'number' ? '12' : field.kind === 'date' || field.kind === 'calendar' ? 'YYYY-MM-DD' : 'Jane Doe';
      control = el(field.kind === 'textarea' ? 'textarea' : 'input', {
        type: field.kind === 'textarea' ? undefined : typed,
        placeholder: placeholder ? sample : undefined,
        readonly: field.readonly,
        autocomplete: 'off',
        oninput: () => set_(control.value),
      });
      control.value = value();
      named(field, control, holder);
      if (field.kind === 'calendar') {
        const open = () => {
          if (holder.querySelector('.pop')) return;
          closeAll();
          const grid = el('div', { role: 'grid', class: 'pop calendar' });
          for (let day = 10; day <= 24; day++) {
            grid.append(el('button', { type: 'button', tabindex: '-1', onclick: () => ((control.value = `2027-04-${day}`), closeAll(), set_(control.value)) }, String(day)));
          }
          holder.append(grid);
          closers.push(() => grid.remove());
        };
        control.onfocus = open;
        control.onclick = open;
      }
    } else if (field.kind === 'select') {
      control = el('select', { onchange: () => set_(control.value) });
      update = () => {
        const options = optionsOf(field);
        control.replaceChildren(el('option', { value: '' }, placeholder ? `Any ${field.label.toLowerCase()}` : 'Choose'), ...options.map((option: string) => el('option', { value: option }, option)));
        control.value = options.includes(value()) ? value() : '';
      };
      named(field, control, holder);
    } else if (field.kind === 'buttonlist') {
      control = el('button', { type: 'button', 'aria-haspopup': 'listbox', 'aria-expanded': 'false' });
      update = () => (control.textContent = value() || (placeholder ? `Choose a ${field.label.toLowerCase()}` : 'Select…'));
      control.onclick = () => {
        if (holder.querySelector('.pop')) return closeAll();
        listbox(holder, field, '', set_);
        control.setAttribute('aria-expanded', 'true');
        closers.push(() => {
          holder.querySelector('.pop')?.remove();
          control.setAttribute('aria-expanded', 'false');
        });
      };
      named(field, control, holder);
    } else if (field.kind === 'inputcombo') {
      control = el('input', { role: 'combobox', 'aria-expanded': 'false', 'aria-controls': `list-${field.id}`, autocomplete: 'off', placeholder: placeholder ? field.options[0] : undefined });
      control.value = value();
      const open = (filter: string) => {
        listbox(holder, field, filter, (option) => ((control.value = option), set_(option)));
        control.setAttribute('aria-expanded', 'true');
        closers.push(() => {
          holder.querySelector('.pop')?.remove();
          control.setAttribute('aria-expanded', 'false');
          // Only a choice of the list counts.
          control.value = value();
        });
      };
      control.onclick = () => open('');
      control.oninput = () => open(control.value);
      named(field, control, holder);
    } else if (field.kind === 'radios' || field.kind === 'drawnradios') {
      const drawn = field.kind === 'drawnradios';
      const options = field.options.map((option: string) => {
        if (!drawn) return el('label', {}, el('input', { type: 'radio', name: field.id, value: option, checked: value() === option, onchange: () => set_(option) }), ` ${option}`);
        return el('div', { role: 'radio', tabindex: '0', 'aria-checked': String(value() === option), onclick: () => set_(option) }, option);
      });
      if (drawn) update = () => options.forEach((node: any, at: number) => node.setAttribute('aria-checked', String(value() === field.options[at])));
      const labelId = `label-${field.id}`;
      control =
        field.labelling === 'group' && !drawn
          ? el('fieldset', {}, el('legend', {}, field.label), ...options)
          : el('div', { role: 'radiogroup', 'aria-label': field.labelling === 'aria-label' ? field.label : undefined, 'aria-labelledby': field.labelling === 'aria-label' ? undefined : labelId }, field.labelling === 'aria-label' ? null : el('span', { id: labelId }, field.label), ...options);
      holder.append(control);
    } else if (field.kind === 'checkbox') {
      control = el('input', { type: 'checkbox', onchange: () => set_(control.checked) });
      control.checked = value();
      named(field, control, holder);
    } else {
      control = el('button', { type: 'button', role: 'switch', class: 'switch', onclick: () => set_(!value()) });
      update = () => control.setAttribute('aria-checked', String(value()));
      named(field, control, holder);
    }
    const error = el('span', { class: 'error' });
    holder.append(error);
    const fields = spec.steps[step]!.fields;
    const before = fields[fields.indexOf(field) - 1];
    const ready = () => !before || valid(before) && values[before.id] !== false;
    if (field.dependency === 'appears') {
      const slot = el('div');
      host.append(slot);
      shown.push(() => {
        if (!ready()) return slot.replaceChildren();
        if (!slot.firstChild) (slot.append(holder), update());
        else update();
      });
      return;
    }
    host.append(holder);
    shown.push(() => {
      update();
      if (field.dependency === 'enabled' || field.dependency === 'options') {
        for (const node of [control, ...control.querySelectorAll('input, [role=radio]')]) {
          if (ready()) (node.removeAttribute('disabled'), node.removeAttribute('aria-disabled'));
          else node.setAttribute(node.matches('[role=radio], div, fieldset') ? 'aria-disabled' : 'disabled', 'true');
        }
      }
    });
  };

  const press = () => {
    closeAll();
    for (const node of fieldsBox.querySelectorAll('.error')) node.textContent = '';
    for (const node of fieldsBox.querySelectorAll('[aria-invalid]')) node.removeAttribute('aria-invalid');
    root.querySelector('[role=alert]')?.remove();
    if (!complete()) {
      if (spec.incomplete === 'alert') fieldsBox.append(el('p', { role: 'alert' }, 'Complete all the fields'));
      if (spec.incomplete === 'fields') {
        for (const field of spec.steps[step]!.fields.filter((item) => !valid(item))) {
          const node: any = document.getElementById(field.id) ?? document.querySelector(`[name="${field.id}"]`);
          node?.setAttribute('aria-invalid', 'true');
          const error = node?.closest('.field')?.querySelector('.error');
          if (error) error.textContent = `${field.label} is required`;
        }
      }
      return;
    }
    if (step + 1 < spec.steps.length) {
      step++;
      render();
    } else {
      close();
      status.textContent = sent;
    }
  };

  const bar = () => {
    const last = step + 1 === spec.steps.length;
    next = el('button', { type: spec.container === 'form' && spec.buttons === 'inside' ? 'submit' : 'button' }, last ? words.send : words.next);
    if (next.type !== 'submit') next.onclick = press;
    const list = [
      spec.back && step > 0 ? el('button', { type: 'button', onclick: () => (step--, render()) }, words.back) : null,
      next,
    ];
    const cancel = el('button', { type: 'button', onclick: () => (close(), (status.textContent = 'Request cancelled')) }, words.cancel);
    if (spec.cancel === 'first') list.unshift(cancel);
    else list.push(cancel);
    return el('div', { class: `actions ${spec.buttons}` }, ...list);
  };

  const close = () => {
    closeAll();
    document.querySelector('body > .sticky')?.remove();
    document.querySelector('.overlay')?.remove();
    root?.remove();
    root = null;
    if (!modal) main.querySelector('.card')?.remove();
  };

  const render = () => {
    closeAll();
    document.querySelector('body > .sticky')?.remove();
    const item = spec.steps[step]!;
    const box = el(spec.container === 'form' ? 'form' : spec.container === 'section' ? 'section' : spec.container === 'fieldset' ? 'fieldset' : 'div', { class: 'box', novalidate: spec.container === 'form' });
    if (spec.container === 'form') box.onsubmit = (event: any) => (event.preventDefault(), press());
    if (spec.container === 'fieldset') box.append(el('legend', {}, item.title));
    shown = [];
    fieldsBox = el('div', { class: 'fields' });
    for (const field of item.fields) draw(field, fieldsBox);
    if (!item.fields.length) fieldsBox.append(el('dl', {}, el('dt', {}, 'Summary'), el('dd', {}, 'Everything is ready to be sent.')));
    const actions = bar();
    box.append(fieldsBox);
    if (spec.buttons === 'inside') box.append(actions);
    const steps =
      spec.steplist === 'none'
        ? null
        : el('ol', { class: 'steps' }, ...spec.steps.map((other, at) => el('li', {}, spec.steplist === 'text' ? other.title : el('button', { type: 'button', disabled: at > step, onclick: () => ((step = at), render()) }, other.title))));
    const content = [el('h2', {}, `${item.title}`), steps, spec.buttons === 'header' ? actions : null, box, spec.buttons === 'footer' ? actions : null];
    const fresh = modal ? el('div', { role: 'dialog', 'aria-modal': 'true', 'aria-label': opener, class: spec.container }) : el('div', { class: 'card' });
    fresh.append(...content.filter(Boolean));
    if (root) root.replaceWith(fresh);
    else if (modal) document.body.append(el('div', { class: 'overlay' }), fresh);
    else main.append(fresh);
    root = fresh;
    if (spec.buttons === 'sticky') document.body.append(actions);
    refresh();
  };

  main.append(el('h1', {}, 'Requests'), status);
  reset();
  if (modal) main.append(el('button', { type: 'button', onclick: () => (reset(), render()) }, opener));
  else render();
}

export function page(spec: Spec): string {
  const data = [spec, BUTTONS[spec.words], OPENER, SENT].map((item) => JSON.stringify(item)).join(',');
  return `<!doctype html>
<html lang="${spec.words === 'es' ? 'es' : 'en'}">
<head><meta charset="utf-8" /><title>Requests</title>
<style>
  body { font-family: sans-serif; }
  .field { position: relative; margin: 8px 0; }
  .pop { position: absolute; top: 100%; left: 0; z-index: 5; background: #eee; padding: 4px; margin: 0; min-width: 220px; list-style: none; }
  .pop li { padding: 4px; cursor: pointer; }
  .calendar button { width: 40px; height: 28px; }
  .overlay { position: fixed; inset: 0; background: rgb(0 0 0 / 30%); }
  .dialog { position: fixed; top: 20px; left: 20%; width: 60%; max-height: 92vh; overflow: auto; background: white; padding: 16px; }
  .drawer { position: fixed; top: 0; right: 0; bottom: 0; width: 460px; overflow: auto; background: white; padding: 16px; }
  .sticky { position: fixed; bottom: 0; left: 0; right: 0; background: #ddd; padding: 8px; }
  main { padding-bottom: 80px; }
  [role=radio] { cursor: pointer; }
  [aria-checked=true]::before { content: '• '; }
  .switch { width: 44px; height: 22px; }
</style></head>
<body><main></main>
<script>const __name = (value) => value;
(${app.toString()})(${data});</script>
</body>
</html>`;
}
