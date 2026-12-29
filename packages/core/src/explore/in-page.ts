// Code that runs inside the explored page. Each function is sent to the browser on its own,
// so it may only use what it is given.
import type { Kind } from '../kinds.ts';

export interface Seen {
  index: number;
  kind: Kind;
  name: string | null;
  // The name a browser gives, where a required mark makes it differ.
  spoken?: string;
  disabled: boolean;
  message: boolean;
  layer: string | null;
  // Set for controls repeated in table rows or list items: the same place in each item.
  group: string | null;
  // The row, list item or card around the control. "near" is what the sections around it are called.
  row: PageRecord | null;
  // The name without what it takes from its row, and whether the rows of its column mostly share one.
  wording: string;
  worded: boolean;
  // The wording most rows of its column share, when they do.
  usual: string | null;
  // The form or dialog whose fields belong to this control.
  form: string | null;
  inputType: string | null;
  options: { label: string; selected: boolean; empty?: boolean }[] | null;
  // Whether a field already has a value, or a choice has been made.
  filled: boolean;
  required: boolean;
  // Whether a button sends the fields around it, rather than only sitting among them.
  submits: boolean;
  min: string;
  max: string;
  // What else says which values a field takes.
  // "suggestions" are what a datalist offers for the field.
  // "key" is the name or id that the value goes by; "digits" that it asks for the number keyboard.
  spec?: { hint: string; pattern: string; minLength: number; maxLength: number; autocomplete: string; suggestions?: string[]; key?: string; digits?: true; quantity?: true; group?: string };
  href: string | null;
  locator: string;
  // Where a control without a name sits, counted only among others without one.
  anchor: string | null;
  // The data-guide attribute as written.
  guide: string | null;
  // Only reported when hidden elements are asked for.
  hidden: boolean;
  // The landmarks around a control that is outside the page's main content, so part of its layout.
  area: string | null;
  // The only control of its landmark that opens a menu: an account or workspace menu.
  account: boolean;
  // A tab that is not the selected one.
  tab?: boolean;
  listbox: boolean;
  // A labelled button that opens a popup: a field that shows its value, such as a date to pick.
  picker?: boolean;
  // All that tells it for a button is that something hears clicks on it: the pointer does not change
  // over it. Component libraries do that to every heading, row and tag they draw.
  listens?: boolean;
}

// An open list of choices; "index" points at each choice among the collected elements.
export interface List {
  options: { label: string; selected: boolean; index: number }[];
}

export interface PageRecord {
  id: number;
  text: string;
  near: string[];
  // Its short texts, by where in the record each one is.
  tags: { at: string; text: string; control: boolean; button: boolean; label?: true }[];
  // The values with a heading: the cells of a table row, and what a description list says. Only
  // given for the rows asked for.
  cells?: { headings: string[]; value: string }[];
}

// A button or link that came with a message, which may be gone by the time the page is read.
export interface Brief {
  kind: 'button' | 'link';
  name: string;
}

export interface Message {
  name: string;
  // What it says part by part, such as its title and its description, without what its buttons say.
  texts: string[];
  guide: string | null;
}

export interface Tables {
  roleKinds: Record<string, Kind>;
  inputKinds: Record<string, Kind | null>;
  tagKinds: Record<string, Kind>;
  hidden?: boolean;
  // Also give the rows and cards that hold a text, by the first of these expressions that any does.
  record?: string[];
}

// Installed before the page's own scripts: notes what is clickable, what is still going to happen
// and every status message, including ones that disappear again.
export function watch() {
  const state = {
    changed: performance.now(),
    timers: new Set<number>(),
    clickable: new WeakSet<EventTarget>(),
    messages: new Map<string, Omit<Message, 'name'>>(),
    // In the order they came, since the page was loaded.
    brief: [] as Brief[],
    // What announced something before, on a page that is kept: it says nothing new while it stays.
    old: new WeakMap<Node, string>(),
    // Puts aside what was announced so far.
    forget() {
      this.messages.clear();
      for (const node of messagesIn(document)) {
        for (const text of textsOf(node)) this.old.set(text, text.textContent ?? '');
      }
    },
    elements: [] as Element[],
    // The address changed and nothing has been drawn since.
    stale: false,
  };
  (window as any).__uiatlas = state;
  const textsOf = (node: Node) => {
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const texts: Node[] = [];
    for (let next = walker.nextNode(); next; next = walker.nextNode()) texts.push(next);
    return texts;
  };

  // What says that it is a message, and what only says that changes in it are read out.
  const TOLD = '[role=status], [role=alert], output';
  const MESSAGE = `${TOLD}, [aria-live=polite], [aria-live=assertive]`;
  // Text for screen readers only is no message that a person sees.
  const unseen = (el: Element) => {
    for (let node: Element | null = el; node && node !== document.body; node = node.parentElement) {
      const box = node.getBoundingClientRect();
      if (box.width <= 1 && box.height <= 1 && (node === el || getComputedStyle(node).overflow !== 'visible')) return true;
    }
    return false;
  };
  // The messages of a region: itself, or each item where it is a list of them.
  const messagesOf = (region: Element): Element[] => {
    if (region.matches('[role=log], [role=timer], [role=marquee]')) return [];
    if (region.matches(TOLD)) return [region];
    // Many pages keep an empty one ready.
    if (!region.textContent?.trim() || region.parentElement?.closest(MESSAGE) || region.querySelector(TOLD) || unseen(region)) return [];
    const items = [...region.querySelectorAll('li')];
    return items.length ? items.filter((item) => item.getClientRects().length) : [region];
  };
  const messagesIn = (root: ParentNode) => [...root.querySelectorAll(MESSAGE)].flatMap(messagesOf);
  // Text that reads on without a break is one part.
  const partsOf = (texts: Node[]) => {
    const parts: { block: Element; text: string }[] = [];
    for (const each of texts) {
      let block = each.parentElement!;
      while (block.parentElement && !block.matches('button, [role=button], a[href]') && getComputedStyle(block).display.startsWith('inline')) block = block.parentElement;
      const last = parts.at(-1);
      if (last?.block === block) last.text += each.textContent;
      else parts.push({ block, text: each.textContent ?? '' });
    }
    return parts.map(({ block, text }) => ({ block, text: text.replace(/\s+/g, ' ').trim() })).filter((part) => part.text);
  };

  // As "routeOf" reads it, which is not at hand on the page.
  const route = () => location.pathname + (/^#!?\//.test(location.hash) ? location.hash.replace(/\?.*$/, '') : '');
  let shown = route();
  const moved = () => {
    if (route() === shown) return;
    shown = route();
    state.stale = true;
    state.changed = performance.now();
  };
  for (const method of ['pushState', 'replaceState'] as const) {
    const original = history[method];
    history[method] = function (...args) {
      original.apply(this, args);
      moved();
    };
  }
  addEventListener('popstate', moved);
  addEventListener('hashchange', moved);

  const listen = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, listener, options) {
    if (type === 'click' || type === 'mousedown' || type === 'pointerdown') state.clickable.add(this);
    listen.call(this, type, listener, options);
  };
  const later = window.setTimeout.bind(window);
  const cancel = window.clearTimeout.bind(window);
  window.setTimeout = ((handler: unknown, delay = 0, ...args: unknown[]) => {
    if (typeof handler !== 'function' || delay > 1000) return later(handler as TimerHandler, delay, ...args);
    const id = later(() => {
      state.timers.delete(id);
      handler(...args);
    }, delay);
    state.timers.add(id);
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = (id) => {
    state.timers.delete(id as number);
    cancel(id);
  };

  // What code puts on the page to measure or to hang popups from, and what it adds to the head, is
  // not the new page being drawn: the old one may still be there while the new one loads.
  const beside = (record: MutationRecord) =>
    document.head?.contains(record.target) ||
    (record.type === 'childList' &&
      record.target === document.body &&
      [...record.addedNodes, ...record.removedNodes].every((node) => !node.textContent?.trim() && !(node instanceof Element && node.querySelector('input, select, textarea, button, img, svg, canvas'))));
  const noteBrief = (added: Node) => {
    const box = added instanceof Element ? added : added.parentElement;
    if (!box?.isConnected) return;
    const region = box.closest(MESSAGE);
    const inside = region ? messagesOf(region).filter((message) => message.contains(box) || box.contains(message)) : messagesIn(box);
    // The buttons of a message may stand beside the part that says it is one.
    const holders = !region && inside.some((message) => message.matches(TOLD)) ? [box] : inside;
    for (const holder of holders) {
      // More text than a message has is a page that holds one.
      if ((holder.textContent ?? '').trim().length > 200) continue;
      for (const el of holder.querySelectorAll('button, [role=button], a[href]')) {
        const name = (el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (name && el.getClientRects().length) state.brief.push({ kind: el.matches('a[href]:not([role=button])') ? 'link' : 'button', name });
      }
    }
  };
  new MutationObserver((records) => {
    state.changed = performance.now();
    if (!records.every(beside)) state.stale = false;
    for (const record of records) record.addedNodes.forEach(noteBrief);
    for (const node of messagesIn(document)) {
      const texts = textsOf(node).filter((each) => state.old.get(each) !== each.textContent);
      if (!texts.length || !node.getClientRects().length) continue;
      const parts = partsOf(texts);
      const said = node.matches(TOLD) ? texts.map((each) => each.textContent).join('') : parts.map((part) => part.text).join(' ');
      const text = said.replace(/\s+/g, ' ').trim();
      if (!text || text.length > 200) continue;
      state.messages.set(text, { guide: node.getAttribute('data-guide'), texts: parts.filter((part) => !part.block.matches('button, [role=button], a[href]')).map((part) => part.text) });
    }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
}

export function collect({ roleKinds, inputKinds, tagKinds, hidden, record }: Tables): { title: string; tab: string; controls: Seen[]; messages: Message[]; brief: Brief[]; lists: List[]; records: PageRecord[] } {
  const state = (window as any).__uiatlas as { clickable: WeakSet<Element>; messages: Map<string, Omit<Message, 'name'>>; brief: Brief[]; records?: Element[]; elements: Element[]; headed?: (cell: Element) => string | undefined };
  const own = (table: object, key: string) => Object.prototype.hasOwnProperty.call(table, key);
  const clean = (text: string | null | undefined) => (text ?? '').replace(/\s+/g, ' ').trim();
  const parentOf = (el: Element): Element | null => el.parentElement ?? (el.getRootNode() as ShadowRoot).host ?? null;
  const above = (el: Element, selector: string): Element | null => {
    for (let node = parentOf(el); node; node = parentOf(node)) if (node.matches(selector)) return node;
    return null;
  };

  const all: Element[] = [];
  const gather = (root: ParentNode) => {
    for (const el of root.querySelectorAll('*')) {
      all.push(el);
      if (el.shadowRoot) gather(el.shadowRoot);
    }
  };
  gather(document.body);

  const visible = (el: Element) => {
    const box = el.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return false;
    if (!el.checkVisibility({ visibilityProperty: true })) return false;
    // Text for screen readers only is not something to click, and neither is a box drawn that way:
    // its label is what the user sees and uses.
    if (el instanceof HTMLInputElement && /^(checkbox|radio)$/.test(el.type) && box.width <= 1) return false;
    if (!(el instanceof HTMLAnchorElement) && box.width <= 1 && box.height <= 1) return false;
    for (let node = parentOf(el); node && node !== document.body; node = parentOf(node)) {
      // What shows only on hover is faded out until then, and clicks go to what lies under it.
      if (getComputedStyle(node).opacity === '0') return false;
      const outer = node.getBoundingClientRect();
      if (outer.width <= 1 && outer.height <= 1 && getComputedStyle(node).overflow !== 'visible') return false;
    }
    // Such as what is left of a list while it closes. Disabled buttons are often styled this way too.
    if (getComputedStyle(el).pointerEvents === 'none' && !el.matches(':disabled, [aria-disabled="true"]')) return false;
    return !el.closest('[aria-hidden="true"], [inert]');
  };

  const textOf = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    if (!(node instanceof Element)) return '';
    if (node.matches('script, style, svg, select, input, textarea, [aria-hidden="true"]')) return '';
    if (node !== document.body && getComputedStyle(node).display === 'none') return '';
    if (node.parentElement instanceof HTMLDetailsElement && !node.parentElement.open && !node.matches('summary')) return '';
    const label = node.getAttribute('aria-label') ?? (node instanceof HTMLImageElement ? node.alt : null);
    if (label) return ` ${label} `;
    const children = node instanceof HTMLSlotElement && node.assignedNodes().length ? node.assignedNodes() : (node.shadowRoot ?? node).childNodes;
    const inline = getComputedStyle(node).display.startsWith('inline');
    const text = [...children].map(textOf).join('');
    return inline ? text : ` ${text} `;
  };

  // A combobox is often labelled by its label and by the value it shows; the value is not its name.
  const referenced = (el: Element, combobox = false) => {
    const parts = (el.getAttribute('aria-labelledby') ?? '')
      .split(/\s+/)
      .flatMap((id) => (el.getRootNode() as Document).getElementById?.(id) ?? []);
    const outside = combobox ? parts.filter((part) => !el.contains(part)) : parts;
    return clean((outside.length ? outside : parts).map((part) => part.textContent ?? '').join(' '));
  };

  // The words of a label, without what the buttons put inside it say.
  const labelText = (label: Node) => [...label.childNodes].map((node) => (node instanceof Element && node.matches('button') ? '' : textOf(node))).join('');

  const nameOf = (el: Element, fromContent: boolean, combobox = false) => {
    const labels = [...((el as HTMLInputElement).labels ?? [])].map(labelText).join(' ');
    const button = el instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(el.type);
    return (
      referenced(el, combobox) ||
      clean(el.getAttribute('aria-label')) ||
      clean(labels) ||
      (button ? clean((el as HTMLInputElement).value) : '') ||
      (fromContent ? clean([...(el.shadowRoot ?? el).childNodes].map(textOf).join('')) : '') ||
      clean(el.getAttribute('alt')) ||
      clean(el.getAttribute('title')) ||
      clean(el.getAttribute('placeholder')) ||
      null
    );
  };

  // What a stylesheet writes before or after an element, such as the mark of a required field, is
  // part of the name a browser gives, though not of its text.
  const generated = (el: Element, which: '::before' | '::after') => {
    const style = getComputedStyle(el, which);
    const said = /^"((?:[^"\\]|\\.)*)"/.exec(style.content)?.[1] ?? '';
    // Glyphs of an icon font, and what is hidden, are not read.
    if (style.display === 'none' || style.visibility === 'hidden' || /[\uE000-\uF8FF]/.test(said)) return '';
    return style.display === 'inline' ? said : ` ${said} `;
  };
  const spokenText = (node: Node): string => {
    if (!(node instanceof Element)) return node.nodeType === 3 ? (node.textContent ?? '') : '';
    if (node.matches('button, input, select, textarea, [aria-hidden=true]')) return '';
    const text = `${generated(node, '::before')}${[...node.childNodes].map(spokenText).join('')}${generated(node, '::after')}`;
    return getComputedStyle(node).display === 'inline' ? text : ` ${text} `;
  };
  const MARKS = /^[\s*\u2217\u2731]+|[\s*\u2217\u2731]+$/g;
  // A field's name without the mark of being required, and the one a browser gives where it differs.
  const unmarked = (el: Element, name: string | null) => {
    if (name === null || !el.matches('input, select, textarea, [role=combobox], [role=checkbox], [role=radiogroup], [role=spinbutton]')) return { name };
    const clear = name.replace(MARKS, '') || name;
    const parts = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).flatMap((id) => document.getElementById(id) ?? []);
    const labels = parts.length ? parts : el.getAttribute('aria-label') ? [] : [...((el as HTMLInputElement).labels ?? [])];
    const written = clean(labels.map(spokenText).join(' '));
    // Only a mark may set the two apart: anything else is not the same name.
    const spoken = written && written.replace(MARKS, '') === clear ? written : name;
    return spoken === clear ? { name: clear } : { name: clear, spoken };
  };

  // The label written beside a field that nothing links to it: no name, but it says what is asked.
  const labelBeside = (field: Element) => {
    for (let box = field.parentElement, level = 0; box && level < 2; box = box.parentElement, level++) {
      const label = box.querySelector(':scope > label:not([for])');
      if (label && !label.querySelector('input, select, textarea')) return textOf(label);
    }
    return '';
  };

  // A dropdown that shows no choice and is not asked for by name is a menu, whatever it is marked
  // as: its options are things to do.
  const saysBesideOptions = (node: Node): boolean =>
    [...node.childNodes].some((child) =>
      child instanceof Element ? child.getAttribute('role') !== 'option' && saysBesideOptions(child) : child.nodeType === 3 && /[\p{L}\p{N}]/u.test(child.textContent ?? ''),
    );
  const isActions = (list: Element) =>
    list.getAttribute('role') === 'listbox' && list.hasAttribute('aria-expanded') && !nameOf(list, false) && !saysBesideOptions(list);

  const nativeKind = (el: Element): Kind | null => {
    const role = el.getAttribute('role');
    if (isActions(el)) return 'button';
    if (role === 'option') {
      const list = el.closest('[role=listbox]');
      if (list && isActions(list)) return 'menuitem';
    }
    if (el.getAttribute('aria-haspopup') === 'listbox') return 'combobox';
    if (role && own(roleKinds, role)) return roleKinds[role]!;
    const tag = el.localName;
    if (el instanceof HTMLInputElement) return own(inputKinds, el.type) ? inputKinds[el.type]! : 'textbox';
    if (tag === 'a') return el.hasAttribute('href') || state.clickable.has(el) || (el as HTMLElement).onclick ? 'link' : null;
    if (own(tagKinds, tag)) return tagKinds[tag]!;
    if (el instanceof HTMLElement && el.isContentEditable && !(el.parentElement?.isContentEditable)) return 'textbox';
    return null;
  };

  const natives = new Map<Element, Kind>();
  for (const el of all) {
    const kind = nativeKind(el);
    if (kind) natives.set(el, kind);
  }
  // Where a wrapper, which is nothing to use itself, says that the one button in it opens a list,
  // that button is the combobox.
  for (const el of [...natives.keys()]) {
    if (!el.matches('[aria-haspopup=listbox]') || el.matches('input, button, select, textarea, a[href], [tabindex], [role=combobox], [role=button]')) continue;
    const inside = [...el.querySelectorAll('*')].filter((child) => natives.has(child));
    if (inside.length !== 1 || !inside[0]!.matches('button, [role=button]')) continue;
    natives.delete(el);
    natives.set(inside[0]!, 'combobox');
  }
  // A box to search in, inside the popup of a list that something else opens, is a field of its own
  // and not another list.
  for (const list of all) {
    if (list.getAttribute('role') !== 'listbox' || !list.id) continue;
    const openers = [...document.querySelectorAll(`[aria-controls~="${CSS.escape(list.id)}"]:is([aria-haspopup=listbox], [role=combobox])`)];
    for (let box = list.parentElement, level = 0; box && box !== document.body && level < 3; box = box.parentElement, level++) {
      if (!openers.some((opener) => !box!.contains(opener))) break;
      const search = box.querySelector('input[role=combobox]');
      if (search) {
        natives.set(search, 'textbox');
        break;
      }
    }
  }

  const holdsControls = new Set<Element>();
  for (const el of natives.keys()) for (let node = parentOf(el); node; node = parentOf(node)) holdsControls.add(node);

  // What names a control is its label, even when clicking it does something.
  const labelling = new Set<string>();
  for (const el of natives.keys()) for (const id of (el.getAttribute('aria-labelledby') ?? '').split(/\s+/)) if (id) labelling.add(id);

  // Elements that act as controls without saying so.
  // A framework that listens at the root leaves on an element a click handler that does nothing,
  // and keeps those the element was given on the element itself: only one of these says it is used.
  const clicked = (el: HTMLElement) => {
    if (!el.onclick) return false;
    if (!/^\s*(function\b[^(]*\([^)]*\)|\([^)]*\)\s*=>)\s*\{\s*\}\s*$/.test(String(el.onclick))) return true;
    return Object.keys(el).some((key) => {
      const kept = (el as unknown as Record<string, Record<string, unknown> | null>)[key];
      return typeof kept === 'object' && ['onClick', 'onMouseDown', 'onPointerDown'].some((name) => typeof kept?.[name] === 'function');
    });
  };
  // What darkens the page behind a dialog closes it when clicked, and is part of it: bare, unnamed
  // and as large as the window.
  const blank = (el: HTMLElement) =>
    !(el.childElementCount || el.textContent?.trim() || el.title || el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby')) &&
    /^(fixed|absolute)$/.test(getComputedStyle(el).position);
  const backdrop = (el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    return blank(el) && box.width >= innerWidth * 0.9 && box.height >= innerHeight * 0.9;
  };
  // As is what lies over a control beside it, to make that easier to press.
  const covers = (el: HTMLElement) => {
    if (!blank(el)) return false;
    const over = el.getBoundingClientRect();
    return [...(el.parentElement?.children ?? [])].some((other) => {
      const { x, y, width, height } = other.getBoundingClientRect();
      return natives.has(other) && visible(other) && over.left <= x + width / 2 && over.right >= x + width / 2 && over.top <= y + height / 2 && over.bottom >= y + height / 2;
    });
  };
  // The box in a dropdown that shows its value, or nothing yet, is pressed to open it and is a part of
  // it. Something small and empty there, such as what clears it, has a use of its own.
  const showsValue = (el: HTMLElement) => {
    const box = above(el, '[role=combobox], [aria-haspopup=listbox]');
    if (!box || natives.get(box) !== 'combobox' || el.title || el.hasAttribute('aria-label')) return false;
    const text = clean(textOf(el));
    return text === clean([...box.childNodes].map(textOf).join('')) && (text !== '' || el.getBoundingClientRect().width * 2 >= box.getBoundingClientRect().width);
  };
  const clickableKind = (el: Element): Kind | null => {
    if (!(el instanceof HTMLElement) || el.matches('body, html, form, label, dialog, svg *')) return null;
    if (labelling.has(el.id) || holdsControls.has(el) || above(el, 'button, a[href], summary, label, [role=button], [role=link]') || showsValue(el)) return null;
    const pointer = getComputedStyle(el).cursor === 'pointer';
    const parent = parentOf(el);
    const starts = pointer && !(parent && getComputedStyle(parent).cursor === 'pointer');
    // Where an app is mounted listens for every click inside it.
    if (parent === document.body && state.clickable.has(el) && !pointer) return null;
    if (starts || clicked(el) || state.clickable.has(el)) return backdrop(el) || covers(el) ? null : 'button';
    return el.tabIndex >= 0 && el.hasAttribute('tabindex') ? 'other' : null;
  };

  // A dropdown whose focusable input is hidden, or a switch drawn over its checkbox, is one widget:
  // the field names it, and what is drawn for it are not controls of their own.
  const FIELD_TAGS = 'input:not([type=hidden]), select, textarea';
  const OPENS_LIST = '[aria-haspopup=listbox]';
  const takesFocus = (el: Element) => el.getAttribute('tabindex') !== '-1';
  const overlap = (a: Element, b: Element) => {
    const [x, y] = [a.getBoundingClientRect(), b.getBoundingClientRect()];
    return x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom;
  };
  // The part that works a hidden field, and the parts that are not listed themselves.
  const standsFor = new Map<Element, HTMLInputElement>();
  const partOf = new Set<Element>();
  const drawnAs = new Map<Element, Element>();
  for (const [field, kind] of natives) {
    if (!(field instanceof HTMLInputElement)) continue;
    const toggle = /^(checkbox|radio)$/.test(field.type);
    const opener = field.matches(`${OPENS_LIST}, [role=combobox]`);
    const drawn = visible(field);
    // A combobox that can be seen is used itself.
    // A slider is often a native range input that cannot be seen, inside the thumb that is drawn.
    const range = field.type === 'range';
    if (!(toggle || range || opener) || ((opener || range) && drawn) || !nameOf(field, false, opener)) continue;
    if (!drawn && !(takesFocus(field) && field.checkVisibility({ visibilityProperty: true }) && !field.closest('[aria-hidden="true"], [inert]'))) continue;
    let box = parentOf(field);
    let parts: Element[] = [];
    let around: Element | undefined;
    // A slider may be squeezed to nothing, several boxes deep, with only its handle drawn.
    for (let level = 0; box && box !== document.body && level < (range ? 5 : 3); level++, box = parentOf(box)) {
      // A box with another field in it holds more than this widget.
      if ([...box.querySelectorAll(FIELD_TAGS)].some((other) => other !== field && takesFocus(other))) break;
      const shown = [box, ...box.querySelectorAll('*')].filter((el) => el !== field && visible(el));
      if (!shown.length) continue;
      around = shown[0];
      const text = clean(textOf(box));
      parts = shown.filter((el) => {
        if (el.matches(`label, ${FIELD_TAGS}, a[href]`) || !(natives.has(el) || clickableKind(el))) return false;
        if (drawn && !overlap(el, field)) return false;
        // A part has no name, opens the list, or is labelled with what the widget shows.
        const label = el.getAttribute('aria-label');
        return !nameOf(el, true) || el.matches(OPENS_LIST) || (label !== null && text.includes(clean(label)));
      });
      break;
    }
    const labels = [...(field.labels ?? [])];
    let target: Element | undefined = drawn ? field : undefined;
    if (!target && opener) target = parts.find((el) => el.matches(OPENS_LIST)) ?? parts.find((el) => el.matches('button, [role=button]')) ?? parts[0] ?? around;
    if (!target && !opener) target = range ? around : labels.find(visible) ?? parts[0];
    if (!target) continue;
    for (const part of [...parts, ...labels]) if (part !== target && part !== field) partOf.add(part);
    if (target !== field) {
      standsFor.set(target, field);
      drawnAs.set(field, target);
      partOf.add(field);
      natives.set(target, kind);
    }
  }

  // The row of "except" is not told apart from its siblings, so that the path fits every row.
  const pathOf = (el: Element, except?: Element | null): string => {
    const steps: string[] = [];
    let node: Element | null = el;
    while (node && node !== document.body) {
      const same: Element[] = [...((node.parentNode as ParentNode | null)?.children ?? [])].filter((item) => item.localName === node!.localName);
      // Dialogs and popups are added at the end of the body, which must not rename what was there.
      const first = node.parentElement === document.body && same[0] === node;
      steps.unshift(same.length > 1 && node !== except && !first ? `${node.localName}:nth-of-type(${same.indexOf(node) + 1})` : node.localName);
      if (!node.parentElement && (node.getRootNode() as ShadowRoot).host) steps.unshift('>>');
      node = parentOf(node);
    }
    return steps.join(' > ').replaceAll('> >> >', '>>');
  };

  // A named control coming or going next to it does not make a nameless one another control.
  const anchorOf = (el: Element) => {
    const nameless = [...(el.parentElement?.children ?? [])].filter(
      (other) => other.localName === el.localName && !clean(textOf(other)) && !other.getAttribute('title'),
    );
    return `${el.parentElement ? pathOf(el.parentElement) : ''} > ${el.localName}~${nameless.indexOf(el)}`;
  };

  // Buttons that leave a form rather than send it.
  const LEAVES = /^(cancel|close|back|previous|reset|clear|discard|dismiss|cancelar|cerrar|volver|atr[aá]s|anterior|limpiar|descartar)\b/i;
  const leaves = (el: Element) => LEAVES.test(nameOf(el, true) ?? '');
  // And those that say they send it, wherever they are among the others.
  const SENDS = /^(next|continue|save|submit|confirm|create|finish|register|send|siguiente|continuar|guardar|enviar|confirmar|crear|finalizar|registrar)\b/i;
  const sends = (el: Element) => SENDS.test(nameOf(el, true) ?? '');
  // Those that only add to a form, or take from it.
  const BUILDS = /^(\+|(add|remove|delete|upload|browse|choose|attach|a[nñ]adir|agregar|quitar|eliminar|subir|elegir|adjuntar)\b)/i;

  // In a form, what sends it. Fields with no button that sends them, as in many dialogs, are sent by
  // the last button, or by one that waits for them. Where no button says that it sends, the words are
  // not ones known here, and each of the last few is tried.
  const submits = (el: Element, box: Element | null) => {
    if (toggleOf(el)) return false;
    if (el instanceof HTMLButtonElement && el.form) {
      if (el.type !== 'button') return true;
      if ([...el.form.elements].some((other) => other instanceof HTMLButtonElement && other.type === 'submit')) return false;
    }
    if (!box) return true;
    const near = outside().get(el)?.beside;
    const buttons = near ?? [...box.querySelectorAll(BUTTONS)].filter(plain);
    // A form sent from outside is not also sent by what it has inside, such as "Add another".
    if (leaves(el) || (!near && box.contains(el) && [...outside().values()].some((sent) => sent.form === box))) return false;
    const staying = buttons.filter((button) => !leaves(button));
    if (staying.at(-1) === el || (buttons.includes(el) && sends(el))) return true;
    if (!staying.some(sends) && staying.filter(mayBeSender).slice(-3).includes(el)) return true;
    // A button left out of the tab order, such as a stepper's, sends nothing. Some libraries also take
    // a disabled button out of it, which is why the last one of a box counts either way.
    return buttons.includes(el) && el.getAttribute('tabindex') !== '-1' && el.matches(':disabled, [aria-disabled="true"]');
  };

  const layerOf = (el: Element) => {
    const box = above(el, 'dialog, [role=dialog], [role=alertdialog], [role=menu], [role=tooltip], [aria-modal=true]');
    if (!box) return null;
    const heading = box.querySelector('h1, h2, h3, h4, [role=heading]');
    const fallback = box.getAttribute('role') === 'menu' ? 'menu' : 'dialog';
    // A small popup with buttons is named by what it says besides them, which is what it asks.
    let asks = '';
    if (box.getAttribute('role') === 'tooltip') {
      const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node && !asks; node = walker.nextNode()) {
        if (!node.parentElement!.closest('button, a[href], [role=button]')) asks = clean(node.textContent);
      }
    }
    return referenced(box) || clean(box.getAttribute('aria-label')) || clean(heading?.textContent) || asks.slice(0, 80) || fallback;
  };

  // What sends fields: their form or dialog. Fields that are in neither, as in many apps built from
  // components, share the nearest box that holds them all with a button after them.
  const FIELDS = 'input:not([type=hidden], [type=submit], [type=button], [type=reset], [type=search]), select, textarea, [role=combobox], [role=radio], [role=checkbox], [role=switch], [role=spinbutton], [aria-haspopup=listbox]';
  const ENCLOSING = 'form, dialog, [role=dialog], [role=alertdialog]';
  const BUTTONS = 'button, [role=button], input[type=submit]';
  const looseBox = (): Element | null => {
    const root = document.querySelector('main') ?? document.body;
    const loose = [...root.querySelectorAll(FIELDS)].filter(
      (field) =>
        !field.closest(`${ENCLOSING}, header, nav, aside, table, [role=grid], [role=search]`) &&
        !/search|filter|buscar|filtrar/i.test(`${field.getAttribute('aria-label')} ${field.getAttribute('placeholder')} ${field.getAttribute('name')}`) &&
        visible(drawnAs.get(field) ?? field.closest('label') ?? field.parentElement ?? field),
    );
    const last = loose.at(-1);
    if (!last) return null;
    let box: Element | null = loose[0]!.parentElement;
    while (box && !loose.every((field) => box!.contains(field))) box = box.parentElement;
    // Components nest deeply, so the way up is long.
    for (; box && !listing(box); box = box.parentElement) {
      const after = [...box.querySelectorAll('button, [role=button], input[type=submit]')].some(
        (button) =>
          !button.matches(`${FIELDS}, [aria-haspopup], [aria-pressed]`) &&
          !button.closest('[aria-haspopup=listbox]') &&
          !loose.some((field) => field.contains(button)) &&
          last.compareDocumentPosition(button) === Node.DOCUMENT_POSITION_FOLLOWING &&
          visible(button),
      );
      if (after) return box;
      if (box === root) break;
    }
    return null;
  };
  // A box that holds a table, or many links, is a page with filters and a list, not a form.
  const listing = (node: Element) => node.querySelector('table, [role=table], [role=grid]') !== null || node.querySelectorAll('a[href]').length > 3;
  // A choice made with buttons: two or more that stand alone in a row under what it is called, either
  // saying which is pressed or drawn so that one of them may differ.
  const toggles = new Map<Element, { key: string; chosen: boolean } | null>();
  const toggleOf = (el: Element): { key: string; chosen: boolean } | null => {
    if (!el.matches('button:not([type=submit]), button[type=submit][aria-pressed], [role=button]')) return null;
    const known = toggles.get(el);
    if (known !== undefined) return known;
    const row = parentOf(el);
    const buttons = row ? [...row.children] : [];
    const states = buttons.filter((button) => button.hasAttribute('aria-pressed'));
    const alike =
      buttons.length >= 2 &&
      buttons.length <= 8 &&
      buttons.every((button) => button.matches('button, [role=button]') && !button.matches('[aria-haspopup], [aria-expanded], [role=tab], a')) &&
      !row!.closest('header, nav, aside, table, [role=toolbar], [role=tablist], [role=grid], [role=menu], [role=listbox]');
    let found: { key: string; chosen: boolean } | null = null;
    if (alike) {
      const before = row!.previousElementSibling;
      const titled = before?.matches('span, label, legend, p, div, h3, h4') && !before.children.length ? clean(before.textContent) : '';
      const named = row!.closest('[role=group], [role=radiogroup], fieldset');
      const called = named ? referenced(named) || clean(named.getAttribute('aria-label') ?? named.querySelector(':scope > legend')?.textContent) : '';
      const label = (titled || called).slice(0, 80);
      if (states.length === buttons.length) found = { key: label || pathOf(row!), chosen: states.some((button) => button.getAttribute('aria-pressed') === 'true') };
      // Without a word on which is pressed, the one that is drawn unlike all the others.
      else if (!states.length && titled && buttons.every((button) => button.matches('button[type=button]'))) {
        const looks = buttons.map((button) => `${button.getAttribute('class')} ${button.getAttribute('data-state')} ${button.getAttribute('aria-checked')}`);
        const odd = looks.filter((look) => looks.filter((other) => other === look).length === 1);
        found = { key: label, chosen: buttons.length === 2 ? odd.length === 2 : odd.length === 1 };
      }
    }
    toggles.set(el, found);
    return found;
  };
  // What the radios of one group are asked together.
  const groupName = (radio: Element) => {
    const box = radio.closest('[role=radiogroup], fieldset');
    return box ? (referenced(box) || clean(box.getAttribute('aria-label') ?? box.querySelector(':scope > legend')?.textContent)).slice(0, 80) : '';
  };
  // A step list and tabs take to a place in a form, they do not send it.
  const plain = (button: Element) =>
    visible(button) && !toggleOf(button) && !button.matches(`${FIELDS}, [aria-haspopup], [aria-pressed]`) && !button.closest('ol, [role=tablist], [role=grid], [aria-haspopup=listbox]');
  const follows = (first: Element, second: Element) => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  // Out of the tab order, as above, unless it is off and says that it sends.
  const mayBeSender = (button: Element) =>
    !leaves(button) &&
    !BUILDS.test(nameOf(button, true) ?? '') &&
    (button.getAttribute('tabindex') !== '-1' || (button.matches(':disabled, [aria-disabled="true"]') && sends(button)));
  const apart = (button: Element) => !button.closest('form, header, nav, aside, [role=toolbar]') && plain(button);
  // The buttons of a box that may send these fields: those after them, or else those before them.
  const around = (box: Element, first: Element, last: Element) => {
    const near = [...box.querySelectorAll(BUTTONS)].filter((button) => apart(button) && !first.contains(button) && !last.contains(button));
    const after = near.filter((button) => follows(last, button));
    if (after.some(mayBeSender)) return after;
    const before = near.filter((button) => follows(button, first));
    return before.some(mayBeSender) ? before : after;
  };
  // A bar that stays on the screen holds the buttons of a form that lies anywhere on the page.
  const inBar = () =>
    [...document.querySelectorAll(BUTTONS)].filter((button) => {
      if (!apart(button) || button.closest(`main, ${ENCLOSING}`)) return false;
      for (let node: Element | null = button; node && node !== document.body; node = node.parentElement) {
        if (/^(fixed|sticky)$/.test(getComputedStyle(node).position)) return true;
      }
      return false;
    });
  // A form with nothing in it that sends it, as a step of a wizard whose Next is in a footer beside
  // it, is sent by the buttons around it, in the nearest box that has any.
  let linked: Map<Element, { form: Element; beside: Element[] }> | undefined;
  const outside = () => {
    if (linked) return linked;
    const links = new Map<Element, { form: Element; beside: Element[] }>();
    const link = (form: Element, beside: Element[]) => beside.forEach((button) => links.set(button, { form, beside }));
    for (const form of document.querySelectorAll('form')) {
      const fields = [...form.querySelectorAll(FIELDS)];
      const last = fields.at(-1);
      // What searches or filters needs no button.
      const says = ['role', 'aria-label', 'name', 'id', 'class'].map((name) => form.getAttribute(name)).join(' ');
      if (!last || /search|filter|buscar|filtr/i.test(says) || fields.every((field) => field.matches('[type=search]'))) continue;
      // Its own, or one anywhere that names it with "form".
      if ([...document.querySelectorAll('button, input[type=submit]')].some((button) => (button as HTMLButtonElement).form === form && (button as HTMLButtonElement).type === 'submit')) continue;
      if (form.id && document.querySelector(`[form="${CSS.escape(form.id)}"]:is(${BUTTONS})`)) continue;
      // A button of its own after the last field sends it; one before is part of a field.
      if ([...form.querySelectorAll(BUTTONS)].some((button) => plain(button) && follows(last, button) && mayBeSender(button))) continue;
      let beside: Element[] = [];
      for (let box = form.parentElement; box && box !== document.body && !listing(box); box = box.parentElement) {
        beside = around(box, form, form);
        if (beside.length || box.matches('main, dialog, [role=dialog], [role=alertdialog]')) break;
      }
      link(form, beside.length || form.closest('dialog, [role=dialog], [role=alertdialog]') ? beside : inBar());
    }
    linked = links;
    // Fields that are in no form or dialog are sent the same way.
    const root = document.querySelector('main') ?? document.body;
    const loose = [...root.querySelectorAll(FIELDS)].filter(
      (field) =>
        !field.closest(`${ENCLOSING}, header, nav, aside, table, [role=grid], [role=search]`) &&
        !/search|filter|buscar|filtrar/i.test(`${field.getAttribute('aria-label')} ${field.getAttribute('placeholder')} ${field.getAttribute('name')}`) &&
        visible(drawnAs.get(field) ?? field.closest('label') ?? field.parentElement ?? field),
    );
    const [first, last] = [loose[0], loose.at(-1)];
    if (!first || !last) return links;
    let common: Element | null = first.parentElement;
    while (common && !loose.every((field) => common!.contains(field))) common = common.parentElement;
    // Components nest deeply, so the way up is long.
    for (let box = common; box && !listing(box); box = box.parentElement) {
      const beside = around(box, first, last).filter((button) => !loose.some((field) => field.contains(button)));
      if (beside.some(mayBeSender)) {
        looseForm = box;
        link(box, beside);
        return links;
      }
      if (box === root) {
        const bar = inBar();
        if (bar.some(mayBeSender)) {
          looseForm = box;
          link(box, bar);
        }
        break;
      }
    }
    return links;
  };
  let looseForm: Element | undefined;
  const formOf = (el: Element) => {
    // The "form" attribute says which form a field or a button belongs to, wherever it is.
    const named = el.hasAttribute('form') ? document.getElementById(el.getAttribute('form')!) : null;
    if (named instanceof HTMLFormElement) return named;
    const sent = outside().get(el);
    if (sent) return sent.form;
    const box = above(el, ENCLOSING);
    if (box) return box;
    return looseForm && looseForm !== el && looseForm.contains(el) ? looseForm : null;
  };

  const classOf = (el: Element) => el.getAttribute('class') ?? '';
  const likeness = (el: Element) => `${el.localName}.${classOf(el)}`;
  const ITEM = 'tbody > tr, li, [role=listitem], [role=row]';
  // A row or a card is what holds one record: a row or a list item, an article, or a box like its
  // neighbours. A card alone among its own neighbours is still like the cards elsewhere.
  const classes = (el: Element) => classOf(el).split(/\s+/).filter(Boolean);
  const alike = (a: Element, b: Element) => {
    const [few, many] = [classes(a), classes(b)].sort((x, y) => x.length - y.length) as [string[], string[]];
    return a.localName === b.localName && (few.length ? few.every((name) => many.includes(name)) : !many.length && a.matches('article, section'));
  };
  // Two of each kind of box that has a like sibling are enough to compare with.
  let repeated: Element[] | undefined;
  const repeatedBoxes = () => {
    if (repeated) return repeated;
    const kinds = new Map<string, Element[]>();
    for (const parent of new Set([...document.body.querySelectorAll('*')].map((el) => el.parentElement!))) {
      for (const same of Map.groupBy([...parent.children], likeness).values()) {
        if (same.length < 2 || !(classOf(same[0]!) || same[0]!.matches('article, section'))) continue;
        const known = kinds.get(likeness(same[0]!)) ?? [];
        if (known.length < 2) kinds.set(likeness(same[0]!), [...known, ...same.slice(0, 2 - known.length)]);
      }
    }
    return (repeated = [...kinds.values()].flat());
  };
  const PARTS = 'a, button, input, select, textarea, label, p, span, h1, h2, h3, h4, h5, h6, td, th, svg, header, nav, aside, footer';
  const isRecord = (el: Element) => {
    if (el.matches(ITEM) || el.matches('article, [role=article]')) return true;
    if (el.matches('[role=group]')) return [...el.children].some((child) => !child.matches('button, [role=button], input') && clean(textOf(child)) !== '');
    if (el.matches(PARTS) || !el.firstElementChild || natives.has(el) || getComputedStyle(el).display.startsWith('inline')) return false;
    return (classOf(el) !== '' || el.matches('section')) && repeatedBoxes().some((other) => alike(el, other) && !el.contains(other) && !other.contains(el));
  };
  const recordOf = (el: Element) => {
    const item = above(el, ITEM);
    if (item) return item;
    for (let node: Element | null = el; node && node !== document.body; node = parentOf(node)) if (isRecord(node)) return node;
    return null;
  };
  const HEADINGS = ':scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6, :scope > [role=heading], :scope > header > h2, :scope > header > h3';
  const named = (el: Element) => referenced(el) || clean(el.getAttribute('aria-label'));
  // A section is called by its accessible name, or by its heading when it has just one.
  const nearOf = (record: Element) => {
    const found: string[] = [];
    for (let node = parentOf(record); node && node !== document.body; node = parentOf(node)) {
      const headings = node.querySelectorAll(HEADINGS);
      const name = named(node) || (headings.length === 1 ? clean(textOf(headings[0]!)) : '');
      if (name) found.push(name);
    }
    return found;
  };
  const rows = new Map<Element, PageRecord>();
  const recordFor = (item: Element) => {
    // What it says inside, and what it is called if that says something else.
    if (!rows.has(item)) {
      const tags = [...item.querySelectorAll('*')].flatMap((el) => {
        const text = el.firstElementChild ? '' : clean(textOf(el));
        // Nor what is in a part of it that is closed.
        if (!text || text.length > 40 || !el.checkVisibility()) return [];
        const at: string[] = [];
        for (let node: Element = el; node !== item; node = node.parentElement!) at.push(`${node.localName}${[...node.parentElement!.children].indexOf(node)}`);
        return [{ at: at.join('<'), text, control: el.closest('a, button, [role=button]') !== null, button: el.closest('button, [role=button]') !== null, ...(el.closest('label') ? { label: true as const } : {}) }];
      });
      rows.set(item, { id: rows.size, text: clean(`${named(item)} ${[...item.childNodes].map(textOf).join('')}`), near: nearOf(item), tags });
    }
    return rows.get(item)!;
  };
  const rowOf = (el: Element) => {
    const item = recordOf(parentOf(el)!);
    return item ? recordFor(item) : null;
  };
  // What is left of a name without the texts of its row and without numbers.
  const wordingOf = (el: Element, name: string | null) => {
    const item = above(el, ITEM)!;
    const texts: string[] = [];
    const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = clean(node.textContent).toLowerCase();
      if (!el.contains(node) && text.length >= 3) texts.push(text);
    }
    let left = (name ?? '').toLowerCase();
    for (const text of texts.sort((a, b) => b.length - a.length)) left = left.replaceAll(text, '*');
    return left.replace(/\d+/g, '#');
  };

  // Rows of a table, and list items that hold more than the control itself, repeat one control.
  const groupOf = (el: Element, kind: Kind, name: string | null) => {
    const item = above(el, ITEM);
    if (!item || item.querySelector(':scope > th:only-child, :scope > [role=columnheader]')) return null;
    const row = item.matches('tr, [role=row]');
    if (!row && clean(textOf(item)) === (name ?? '')) return null;
    const container = above(el, 'table, ul, ol, [role=table], [role=grid], [role=list]') ?? parentOf(item)!;
    const cell = above(el, 'td, th, [role=cell], [role=gridcell]');
    // Counted within its cell, so that what other cells hold for one role or state does not shift it.
    // A menu drawn inside the cell has its own places: it is not there until it is opened.
    const within = cell ?? item;
    const popupOf = (node: Element) => {
      for (let up = node.parentElement; up && up !== within; up = up.parentElement) if (/^(absolute|fixed)$/.test(getComputedStyle(up).position)) return up;
      return null;
    };
    const popup = popupOf(el);
    const peers = [...within.querySelectorAll('*')].filter((other) => natives.get(other) === kind && popupOf(other) === popup);
    const index = cell ? [...cell.parentElement!.children].indexOf(cell) : 0;
    // A column is told by its header where it has one, since not every role sees the same columns.
    const header = cell && container.querySelector('thead tr')?.children[index];
    const column = header ? clean(textOf(header)) || index - cell!.parentElement!.children.length : index;
    // The container is told by its order among its own kind: a banner appearing above must not make
    // its rows look like new controls.
    const which = [...document.querySelectorAll(container.localName)].filter((other) => likeness(other) === likeness(container)).indexOf(container);
    return `${likeness(container)}:${which}|${column}|${popup ? 'popup ' : ''}${Math.max(peers.indexOf(el), 0)}`;
  };

  // The landmarks around an element that is not part of the main content. Without a main element, a
  // header or footer that holds the heading of the page is content too.
  const hasMain = document.querySelector('main, [role=main]') !== null;
  const CONTENT = 'main, [role=main], dialog, [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [aria-modal=true], article, section, table';
  const LANDMARK = 'header, nav, aside, footer, [role=banner], [role=navigation], [role=complementary], [role=contentinfo]';
  const landmarks = (el: Element) => {
    if (above(el, CONTENT)) return [];
    const found: Element[] = [];
    for (let node = above(el, LANDMARK); node; node = above(node, LANDMARK)) {
      if (hasMain || !node.matches('header, footer') || !node.querySelector('h1')) found.unshift(node);
    }
    return found;
  };
  // The navigation a link belongs to, unless it is a breadcrumb: that one says where this screen is,
  // so it is part of the screen. It is named as one, or it is the ordered list the pattern asks for.
  const inMenu = (el: Element) => {
    const nav = el.closest('nav, [role=navigation]');
    if (!nav) return false;
    const said = `${nav.getAttribute('aria-label') ?? ''} ${nav.getAttribute('class') ?? ''} ${nav.parentElement?.getAttribute('class') ?? ''}`;
    return !/crumb|migas/i.test(said) && !(el.closest('ol') && !nav.querySelector('ul'));
  };
  const opensMenu = '[aria-haspopup=menu], [aria-haspopup=true]';

  // Choices of a list are values of one control, not controls of their own.
  const labelOf = (option: Element) => clean(option.getAttribute('aria-label')) || clean(option.getAttribute('title')) || clean(textOf(option));
  // Some libraries describe an open list to screen readers only, and draw the choices beside it.
  const drawnFor = (list: Element) => {
    const popup = list.parentElement;
    if (!popup || visible(list) || !list.id || !document.querySelector(`[aria-expanded=true][aria-controls~="${CSS.escape(list.id)}"]`)) return [];
    const labels = new Set([...list.querySelectorAll('[role=option]')].map(labelOf));
    const hit = [...popup.querySelectorAll('*')].find((item) => !list.contains(item) && item.hasAttribute('title') && labels.has(labelOf(item)) && visible(item));
    return hit ? [...hit.parentElement!.children].filter((item) => item.localName === hit.localName && visible(item)) : [];
  };
  const drawn = new Map(all.filter((el) => el.getAttribute('role') === 'listbox').map((list) => [list, drawnFor(list)]));
  const drawnOptions = new Set([...drawn.values()].flat());
  // What holds a list and the choices drawn for it, or wraps that, is the list and not a button.
  const listBoxes = [...drawn].flatMap(([list, options]) => (options.length ? [list.parentElement!] : []));
  const drawsList = (el: Element) => listBoxes.some((box) => box.contains(el) || el.contains(box));
  // What a choice is made of, such as a link drawn in it, is that choice.
  const inList = (el: Element) => {
    const option = el.closest('[role=option]');
    const list = option && above(option, '[role=listbox]');
    return (list !== null && !isActions(list)) || drawnOptions.has(el) || [...drawnOptions].some((drawnOption) => drawnOption.contains(el));
  };
  // Where the choices are drawn beside the list, its own are only there to be read out, though each
  // may take up room that is cut off.
  const choices = (list: Element) => {
    const beside = drawn.get(list)!;
    const own = beside.length ? beside : [...list.querySelectorAll('[role=option]')].filter(visible);
    return own.filter((o) => !o.matches('[aria-disabled="true"]'));
  };

  // A date written part by part is one field.
  const segmented = new Set<Element>();
  const parts = Map.groupBy(all.filter((el) => el.getAttribute('role') === 'spinbutton'), (el) => above(el, '[role=group]'));
  for (const [group, segments] of parts) {
    if (!group || segments.length < 2) continue;
    segmented.add(group);
    for (const segment of segments) natives.delete(segment);
    natives.set(group, 'date');
  }
  const selected = (option: Element) => option.getAttribute('aria-selected') === 'true';
  // A list that a combobox opens is that combobox, not another control.
  const popupOfCombobox = (list: Element) =>
    list.id !== '' &&
    [...document.querySelectorAll(`[aria-controls~="${CSS.escape(list.id)}"], [aria-owns~="${CSS.escape(list.id)}"]`)].some((trigger) =>
      trigger.matches('[role=combobox], [aria-haspopup=listbox]'),
    );

  const addressShapeOf = (address: string) => {
    const { pathname, hash } = new URL(address, location.href);
    return (/^#!?\//.test(hash) ? pathname + hash.replace(/\?.*$/, '') : pathname).replace(/\/(\d+|[0-9a-f-]{24,})(?=\/|$)/gi, '/:id');
  };
  const addressShape = (el: Element) => (el instanceof HTMLAnchorElement && el.hasAttribute('href') ? addressShapeOf(el.href) : '');
  // Beside others like it, a link with a digit in its address leads to a record: "/people/M103".
  const recordShape = (el: Element) => addressShape(el).replace(/\/(?=[^/]*\d)[^/]+(?=\/|$)/g, '/:id');
  // A card or a section among others like it, which repeats its controls as a row does.
  const cardOf = (el: Element, name: string | null) => {
    if (above(el, ITEM) || above(el, 'header, nav, aside, footer')) return null;
    for (let node = parentOf(el); node && node !== document.body; node = parentOf(node)) {
      const siblings = [...(node.parentElement?.children ?? [])].filter((other) => likeness(other) === likeness(node!));
      if (siblings.length < 2 || !(classOf(node) || node.matches('article, section'))) continue;
      if (natives.has(node) || node.querySelector('input:not([type=checkbox]), select, textarea') || clean(textOf(node)) === name) return null;
      return node;
    }
    return null;
  };
  // Names that are only data: a time or a date and whose it is, or siblings that differ by a number.
  const dataOf = (el: Element, name: string | null) => {
    if (!name || !/\d/.test(name)) return null;
    if (/^\d{1,2}([:h]\d{2}|[/-]\d{1,2})/.test(name)) return 'when';
    if (/^(page|p[aá]gina) \d+$/i.test(name)) return 'page';
    const shape = (text: string) => text.toLowerCase().replace(/\d+/g, '#');
    const peers = [...(el.parentElement?.children ?? [])].filter((other) => other !== el && likeness(other) === likeness(el));
    return peers.some((other) => shape(clean(textOf(other))) === shape(clean(textOf(el))) && clean(textOf(el)) !== '') ? shape(name) : null;
  };
  const cards = new Map<Seen, { column: string; item: Element; record: boolean }>();

  // A list that floats over the page while something that opens a list is open, and that nothing
  // else claims, is that one's popup.
  const floating = (el: Element) => {
    for (let node: Element | null = el; node && node !== document.body; node = parentOf(node)) {
      if (/^(absolute|fixed)$/.test(getComputedStyle(node).position)) return true;
    }
    return false;
  };
  const openList = () =>
    [...document.querySelectorAll(`[aria-expanded=true]:is([role=combobox], ${OPENS_LIST})`)].some(
      (trigger) => !document.getElementById(trigger.getAttribute('aria-controls') ?? ''),
    );

  // What lies under a layer over the whole page cannot be used until the layer is gone.
  const layers = all.filter((el) => {
    const style = getComputedStyle(el);
    if (style.position !== 'fixed' || style.pointerEvents === 'none' || style.visibility === 'hidden' || Number(style.zIndex) < 0) return false;
    const box = el.getBoundingClientRect();
    return box.width >= innerWidth * 0.95 && box.height >= innerHeight * 0.95;
  });
  const corner = layers.length ? document.elementFromPoint(2, 2) : null;
  const top = layers.find((layer) => layer.contains(corner));
  const covered = (el: Element) => {
    // What comes after the layer in the page is drawn over it, such as a dialog beside its mask.
    if (!top || top.contains(el) || !(top.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING)) return false;
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    // Outside the window nothing can be asked, but a layer over the page is over that too.
    return !hit || top.contains(hit);
  };

  const controls: Seen[] = [];
  state.elements = [];
  for (const el of all) {
    if (partOf.has(el) || inList(el) || (el.getAttribute('role') === 'spinbutton' && segmented.has(above(el, '[role=group]')!))) continue;
    let target: Element = el;
    let kind = natives.get(el) ?? (drawsList(el) ? null : clickableKind(el));
    // A styled label often stands in for a hidden checkbox or file field.
    // Not for one that is inert, which cannot be used at all.
    if (el instanceof HTMLLabelElement && el.control && !visible(el.control)) kind = el.control.closest('[inert], [aria-hidden="true"]') ? null : natives.get(el.control) ?? null;
    if (!kind) continue;
    // A closed dropdown that is the list itself shows no choices until it is opened, as any combobox.
    const listbox = el.getAttribute('role') === 'listbox' && !isActions(el) && (el.getAttribute('aria-expanded') !== 'false' || choices(el).length > 0);
    if (listbox && (popupOfCombobox(el) || (floating(el) && openList()))) continue;
    const shown = visible(target) && !covered(target);
    if (!shown && !hidden) continue;
    const role = el.getAttribute('role');
    const message = role === 'status' || role === 'alert';
    const widget = standsFor.get(el);
    const field: Element = widget ?? (el instanceof HTMLLabelElement ? el.control! : el);
    // What a slider shows is its value: it takes no name from its content.
    const fromContent = (role !== 'slider' && ['button', 'link', 'menuitem', 'other'].includes(kind)) || /^(checkbox|switch)$/.test(role ?? '') || el !== field;
    const content = fromContent && !field.matches('input, select, textarea');
    const name = widget
      ? nameOf(widget, false, kind === 'combobox')
      : el !== field
        ? clean(textOf(el)) || nameOf(field, false)
        : nameOf(el, content, kind === 'combobox');
    if (message && !name) continue;
    const box = formOf(el);
    let group = groupOf(el, kind, name);
    const data = group === null && !message ? dataOf(el, name) : null;
    if (data) group = `data|${likeness(el)}|${addressShape(el)}|${data}`;
    const ticked = (node: Element) => node.getAttribute('aria-checked') === 'true';
    // Radios, checkboxes and switches made of other elements say what they are with their role.
    const custom = field instanceof HTMLInputElement ? null : role;
    const radio = custom === 'radio' || (field instanceof HTMLInputElement && field.type === 'radio');
    const toggle = kind === 'button' ? toggleOf(field) : null;
    const chosen = toggle
      ? toggle.chosen
      : segmented.has(el)
      ? [...el.querySelectorAll('[role=spinbutton]')].every((segment) => segment.hasAttribute('aria-valuenow'))
      : custom === 'radio'
      ? [...(field.closest('[role=radiogroup]') ?? parentOf(field)!).querySelectorAll('[role=radio]')].some(ticked)
      : custom === 'checkbox' || custom === 'switch'
      ? ticked(field)
      : radio && field instanceof HTMLInputElement
      ? field.name
        ? [...(field.form ?? document).querySelectorAll<HTMLInputElement>(`input[type=radio][name="${CSS.escape(field.name)}"]`)].some((other) => other.checked)
        : field.checked
      : field instanceof HTMLInputElement && field.type === 'checkbox'
        ? field.checked
        : ((field as HTMLInputElement).value ?? '') !== '';
    const picker =
      kind === 'button' &&
      field.matches('button[aria-haspopup=dialog], button[aria-haspopup=grid]') &&
      [...((field as HTMLButtonElement).labels ?? [])].some((label) => !label.contains(field));
    const listens =
      kind === 'button' && !natives.has(el) && el instanceof HTMLElement && !clicked(el) && !el.hasAttribute('tabindex') && getComputedStyle(el).cursor !== 'pointer';
    controls.push({
      index: state.elements.length,
      ...(picker ? { picker } : {}),
      ...(listens ? { listens } : {}),
      kind,
      ...unmarked(field, name && name.slice(0, 200)),
      disabled: field.matches(':disabled, [aria-disabled="true"]'),
      message,
      layer: layerOf(el),
      group,
      row: rowOf(el),
      wording: group === null || data ? '' : wordingOf(el, name),
      worded: false,
      usual: null,
      form: box ? pathOf(box) : null,
      // A text field that is a spin button counts something.
      inputType: segmented.has(el)
        ? 'segments'
        : toggle
          ? 'radio'
          : field instanceof HTMLInputElement
          ? field.type === 'text' && field.getAttribute('role') === 'spinbutton' ? 'number' : field.type
          : radio ? 'radio' : null,
      options:
        field instanceof HTMLSelectElement
          ? [...field.options]
              .filter((option) => !option.disabled)
              .map((option) => ({ label: clean(option.label), selected: option.selected, empty: option.value === '' }))
          : listbox
            ? choices(el).map((option) => ({ label: labelOf(option), selected: selected(option) }))
            : null,
      filled: chosen,
      required: field.matches('[required], [aria-required="true"]'),
      submits: submits(el, box),
      min: field.getAttribute('min') ?? field.getAttribute('aria-valuemin') ?? '',
      max: field.getAttribute('max') ?? field.getAttribute('aria-valuemax') ?? '',
      spec: {
        hint: clean(
          [
            field.getAttribute('placeholder'),
            field.getAttribute('title'),
            ...(field.getAttribute('aria-describedby') ?? '').split(/\s+/).map((id) => (id ? document.getElementById(id)?.textContent : '')),
            name ? '' : labelBeside(field),
          ].join(' '),
        ),
        pattern: field.getAttribute('pattern') ?? '',
        minLength: Number(field.getAttribute('minlength') ?? 0),
        maxLength: Number(field.getAttribute('maxlength') ?? 0),
        autocomplete: field.getAttribute('autocomplete') ?? '',
        ...(radio ? { group: groupName(field) } : {}),
        ...(toggle ? { key: toggle.key } : field.getAttribute('name') || field.id ? { key: field.getAttribute('name') || field.id } : {}),
        ...(field instanceof HTMLInputElement && /^(numeric|decimal)$/.test(field.inputMode) ? { digits: true as const } : {}),
        // A box for a quantity, though it is one for text: it has a point to type, or steps.
        ...(field instanceof HTMLInputElement && (field.inputMode === 'decimal' || field.getAttribute('role') === 'spinbutton') ? { quantity: true as const } : {}),
        ...(field instanceof HTMLInputElement && field.list?.options.length
          ? { suggestions: [...field.list.options].map((option) => option.value).filter(Boolean).slice(0, 10) }
          : {}),
      },
      href: el instanceof HTMLAnchorElement && el.hasAttribute('href') && !el.hasAttribute('download') ? el.href : null,
      locator: pathOf(widget ?? el, group === null ? null : above(el, ITEM)),
      anchor: name ? null : anchorOf(el),
      guide: el.getAttribute('data-guide') ?? field.getAttribute('data-guide'),
      hidden: !shown,
      area:
        landmarks(el).map((mark) => mark.getAttribute('role') ?? mark.localName).join('>') ||
        // Some layouts are one main element, navigation and all: a link of a navigation in it is the
        // same link wherever it shows.
        (kind === 'link' && el instanceof HTMLAnchorElement && el.hasAttribute('href') && inMenu(el) ? 'nav' : null) ||
        // A menu drawn beside the main content without a landmark still leads the same way everywhere.
        (hasMain && kind === 'link' && el instanceof HTMLAnchorElement && el.hasAttribute('href') && !above(el, CONTENT) ? 'outside' : null),
      tab: el.matches('[role=tab]:not([aria-selected=true])'),
      account: el.matches(opensMenu) && (landmarks(el)[0]?.querySelectorAll(opensMenu).length ?? 0) === 1,
      listbox,
    });
    const card = group === null && ['button', 'link', 'checkbox'].includes(kind) ? cardOf(el, name) : null;
    if (card) {
      const control = controls.at(-1)!;
      const container = card.parentElement!;
      const which = [...document.querySelectorAll(container.localName)].filter((other) => likeness(other) === likeness(container)).indexOf(container);
      cards.set(control, {
        column: `card|${likeness(container)}:${which}|${likeness(card)}|${kind}|${likeness(el)}|${recordShape(el)}`,
        item: card,
        record: recordShape(el).includes(':id'),
      });
    }
    // In a list, a name made from what its item says stays the same control wherever it sits in it.
    const item = above(el, ITEM);
    if (group !== null && item && !data && !item.matches('tr, [role=row]')) {
      const wording = controls.at(-1)!.wording;
      if (wording.includes('*') && /\p{L}/u.test(wording)) controls.at(-1)!.group = `row|${group.split('|').slice(0, -2).join('|')}|${kind}|${wording}`;
    }
    state.elements.push(target);
  }
  // Cards repeat a control when they name it alike, or each links to its own record. Sections that
  // each have their own buttons are left alone.
  for (const column of Map.groupBy([...cards], ([, card]) => card.column).values()) {
    const texts = (item: Element) => {
      const found: string[] = [];
      const walker = document.createTreeWalker(item, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) found.push(clean(node.textContent).toLowerCase());
      return found.filter((text) => text.length >= 3);
    };
    for (const [control, { item }] of column) {
      const name = (control.name ?? '').toLowerCase();
      // Its own text is not what the card says about it.
      const others = texts(item).filter((text) => text !== name).sort((a, b) => b.length - a.length);
      control.wording = others.reduce((left, text) => left.replaceAll(text, '*'), name).replace(/\d+/g, '#');
    }
    const shared = Math.max(...[...Map.groupBy(column, ([control]) => control.wording).values()].map((same) => same.length));
    if (shared < 2 && !column.every(([, card]) => card.record)) continue;
    for (const [control, card] of column) {
      control.group = card.column;
      control.worded = shared >= 2;
    }
  }
  // In a column where most rows share a wording, another wording is another control: a button
  // that took the place of the usual one. Where every row differs, the names are only data, and so
  // they are in links to records, even when two rows are about the same one.
  // Without a usual wording, buttons that say what they do, and nothing about their row, are still
  // different controls: "Hand over" in the rows of one state and "Set aside" in those of another. A
  // person, a title or a code in the same place is data.
  const commands = (column: Seen[], group: string) => {
    const header = group.split('|').at(-2)!;
    // A column headed by a thing holds names of those things.
    const holdsNames = /name|title|member|client|customer|patient|book|product|item|category|type|nombre|t[ií]tulo|cliente|paciente|libro|producto|categor|tipo/i.test(header);
    const actions = /actions?|acci[oó]n|opci[oó]n|options?/i.test(header);
    const command = (c: Seen) => {
      const name = c.name ?? '';
      const words = name.split(' ');
      if (c.kind !== 'button' || !name || name.length > 30 || words.length > 4 || /[\d@]/.test(name) || c.wording !== name.toLowerCase()) return false;
      // In sentence case, as a command is written, and not as a name is.
      return actions || (words.length === 1 ? !holdsNames : words.slice(1).some((word) => /^\p{Ll}/u.test(word)));
    };
    const said = new Set(column.map((c) => c.wording)).size;
    return said > 1 && said <= 4 && (column.length <= 3 || said < column.length) && column.every(command);
  };
  for (const [group, column] of Map.groupBy(controls.filter((c) => c.group !== null && !/^(card|data|row)\|/.test(c.group)), (c) => c.group!)) {
    if (column.some((c) => c.href !== null && addressShapeOf(c.href).includes(':id'))) continue;
    let [usual, same] = [...Map.groupBy(column, (c) => c.wording)].sort((a, b) => b[1].length - a[1].length)[0]!;
    if (same.length < 2 || same.length * 2 <= column.length) {
      if (!commands(column, group)) continue;
      // No wording is the usual one, so each control is told by its own.
      usual = '';
    }
    for (const control of column) {
      control.usual = usual;
      control.worded = control.wording !== usual;
    }
  }
  const lists = all
    .filter((el) => el.getAttribute('role') === 'listbox' && !isActions(el) && (visible(el) || drawn.get(el)!.length))
    .map((list) => ({
      options: choices(list).map((option) => ({ label: labelOf(option), selected: selected(option), index: state.elements.push(option) - 1 })),
    }));
  // What a header shows, without what is hidden in it, and what it is called.
  const headingsOf = (header: Element) => {
    const shown: string[] = [];
    const walker = document.createTreeWalker(header, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const holder = node.parentElement!;
      if (holder === header || visible(holder)) shown.push(node.textContent ?? '');
    }
    return [clean(shown.join(' ')), clean(header.getAttribute('aria-label')), clean(textOf(header))].filter(Boolean);
  };
  const TABLE = 'table, [role=table], [role=grid], [role=treegrid]';
  const CELL = 'td, th, [role=cell], [role=gridcell], [role=rowheader], [role=columnheader]';
  const spanOf = (cell: Element) => Number(cell.getAttribute('colspan') ?? cell.getAttribute('aria-colspan')) || 1;
  const columnsOf = (row: Element) => {
    let at = 0;
    return [...row.children].filter((child) => child.matches(CELL)).map((cell) => ({ cell, from: at, to: (at += spanOf(cell)) }));
  };
  const headOf = (table: Element) =>
    table.querySelector(':scope > thead > tr:last-child') ??
    [...table.querySelectorAll('tr, [role=row]')].find(
      (row) => row.querySelector(':scope > [role=columnheader]') || (row.children.length > 1 && [...row.children].every((cell) => cell.matches('th'))),
    );
  // The headings of a table that scrolls under them may be a table of their own, with the same columns
  // and nothing else in it. It is the only other table in the closest box that holds one.
  const headBeside = (table: Element, row: Element) => {
    let around = table.parentElement;
    while (around && around.querySelectorAll(TABLE).length < 2) around = around.parentElement;
    const others = [...(around?.querySelectorAll(TABLE) ?? [])].filter((other) => other !== table);
    const head = others.length === 1 ? headOf(others[0]!) : undefined;
    const alone = head && [...others[0]!.querySelectorAll('tr, [role=row]')].every((each) => each.closest('thead') || each === head);
    return alone && columnsOf(head).at(-1)?.to === columnsOf(row).at(-1)?.to ? head : undefined;
  };
  // What a cell is a value of: its column, or the term before it.
  const heads = new Map<Element, ReturnType<typeof columnsOf> | null>();
  const headed = (cell: Element): string | undefined => {
    if (cell.matches('dd')) {
      let term = cell.previousElementSibling;
      while (term?.matches('dd')) term = term.previousElementSibling;
      return term?.matches('dt') ? headingsOf(term)[0] : undefined;
    }
    const row = above(cell, 'tr, [role=row]');
    const table = row && above(row, TABLE);
    if (!table) return undefined;
    if (!heads.has(table)) {
      const head = headOf(table) ?? headBeside(table, row);
      heads.set(table, head ? columnsOf(head) : null);
    }
    const columns = heads.get(table);
    const own = columnsOf(row).find((each) => each.cell === cell);
    const header = own && columns?.find((each) => own.from >= each.from && own.from < each.to);
    // Without a row of headings, a row says in its first cell what the others are of.
    const [first] = row.children;
    if (!columns && first && first !== cell) return [headingsOf(first)[0] ?? ''].find((name) => /\p{L}/u.test(name) && name.length <= 40);
    return header && header.cell !== cell ? headingsOf(header.cell)[0] : undefined;
  };
  state.headed = headed;
  const cellsOf = (box: Element) => {
    const found: NonNullable<PageRecord['cells']> = [];
    const table = box.matches('tr, [role=row]') ? above(box, TABLE) : null;
    const head = table && (headOf(table) ?? headBeside(table, box));
    if (head && head !== box) {
      const headers = columnsOf(head);
      for (const { cell, from } of columnsOf(box)) {
        const header = headers.find((each) => from >= each.from && from < each.to);
        if (header) found.push({ headings: headingsOf(header.cell), value: clean(textOf(cell)) });
      }
    }
    for (const term of box.querySelectorAll('dt')) {
      const value = term.nextElementSibling;
      if (value?.matches('dd') && value.checkVisibility()) found.push({ headings: headingsOf(term), value: clean(textOf(value)) });
    }
    return found;
  };
  const heading = clean(document.querySelector('h1')?.textContent);
  // The innermost rows and cards that say "record", whether or not they have controls.
  let records: PageRecord[] = [];
  if (record !== undefined) {
    // An item that is nothing but text counts when all of them are asked for.
    const every = record.includes('');
    const itemOf = (el: Element) => (every && el.matches(ITEM) ? el : above(el, ITEM));
    const boxes = new Set(all.filter((el) => (itemOf(el) || isRecord(el)) && visible(el)).map((el) => itemOf(el) ?? el));
    for (const source of record) {
      const says = new RegExp(source, 'iu');
      const holding = [...boxes].filter((box) => says.test(recordFor(box).text));
      if (!holding.length) continue;
      const innermost = holding.filter((box) => !holding.some((other) => other !== box && box.contains(other)));
      records = innermost.map((box) => ({ ...recordFor(box), cells: cellsOf(box) }));
      state.records = innermost;
      break;
    }
  }
  const tab = [...document.querySelectorAll('[role=tab][aria-selected=true]')].map((el) => clean(textOf(el))).join(' | ');
  return { title: heading || clean(document.title), tab, controls, messages: [...state.messages].map(([name, more]) => ({ name, ...more })), brief: state.brief, lists, records };
}

// A part of the page that says one thing.
export interface Line {
  // All it says, and that without what its buttons say, which is nothing where it is no more than them.
  text: string;
  value: string;
  // What that is the value of: a column, a term, or the label beside or under it.
  heading?: string;
  // It only names something else.
  title?: true;
}

// What the page says part by part, or the row that was just looked for if "within" says so.
export function pageLines(within: boolean | void): Line[] {
  interface Piece {
    text: string;
    el: Element;
  }
  interface Said extends Line {
    own: Element;
    cell: boolean;
    link: boolean;
  }
  const state = (window as any).__uiatlas as { records?: Element[]; headed?: (cell: Element) => string | undefined } | undefined;
  const clean = (text: string) => text.replace(/\s+/g, ' ').trim();
  const lettered = (text: string) => /\p{L}/u.test(text);
  const BUTTON = 'button, [role=button], [role=tab], [role=menuitem], summary';
  const CELL = 'td, dd, [role=cell], [role=gridcell]';
  const TITLE = 'h1, h2, h3, h4, h5, h6, [role=heading], th, dt, caption, legend, label, [role=columnheader], [role=rowheader]';
  const root = within ? state?.records?.[0] : document.body;
  const lines: Said[] = [];
  if (!root) return [];
  let pieces: Piece[] = [];
  // An element and all that it is in, out of the shadow roots too.
  const pathOf = (el: Element) => {
    const path = [];
    for (let node: Element | null = el; node; node = node.parentElement ?? (node.getRootNode() as ShadowRoot).host ?? null) path.push(node);
    return path;
  };
  const join = (some: Piece[]) => clean(some.map((piece) => piece.text).join(''));
  const add = (some: Piece[], own: Element, cell: boolean) => {
    const text = join(some);
    if (!text) return;
    const value = join(some.filter(({ el }) => !el.closest(BUTTON)));
    const heading = cell ? state?.headed?.(own) : undefined;
    const link = !cell && some.every((piece) => !piece.text.trim() || piece.el.closest('a[href]'));
    lines.push({ text, value, own, cell, link, ...(heading ? { heading } : {}), ...(own.closest(TITLE) && !cell ? { title: true as const } : {}) });
  };
  const close = () => {
    const filled = pieces.filter((piece) => piece.text.trim());
    if (filled.length) {
      const ways = filled.map(({ el }) => pathOf(el));
      const own = ways[0]!.find((el) => ways.every((way) => way.includes(el))) ?? document.body;
      // Words side by side, each in an element of its own, are as many parts.
      const apart = Map.groupBy(filled, (_, at) => ways[at]![ways[at]!.indexOf(own) - 1] ?? own);
      if (apart.has(own)) add(pieces, own, false);
      else for (const [part, some] of apart) add(some, part, false);
    }
    pieces = [];
  };
  let cell: Element | undefined;
  const walk = (parent: ParentNode, shown: boolean) => {
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && shown) pieces.push({ text: node.textContent ?? '', el: parent instanceof ShadowRoot ? parent.host : (parent as Element) });
      if (!(node instanceof Element) || node.matches('script, style, noscript, template, select, datalist')) continue;
      const style = getComputedStyle(node);
      if (style.display === 'none' || (parent instanceof HTMLDetailsElement && !parent.open && !node.matches('summary'))) continue;
      const into = () => walk(node.shadowRoot ?? node, style.visibility !== 'hidden');
      if (cell) {
        // All of a cell is one value.
        pieces.push({ text: ' ', el: node });
        into();
        pieces.push({ text: ' ', el: node });
      } else if (node.matches(CELL) && !node.querySelector(`${CELL}, dt`)) {
        close();
        cell = node;
        into();
        add(pieces, node, true);
        pieces = [];
        cell = undefined;
      } else {
        const inline = style.display.startsWith('inline') || style.display === 'contents';
        if (!inline) close();
        into();
        if (!inline) close();
      }
    }
  };
  walk(root, true);
  close();
  // Two parts alone in a box are often a label and its value, or a figure and what it counts.
  const boxes = new Map<Element, Said[]>();
  for (const line of lines) {
    if (line.cell || !line.value) continue;
    for (let box = line.own.parentElement; box && root.contains(box); box = box.parentElement) {
      if (!boxes.has(box)) boxes.set(box, []);
      boxes.get(box)!.push(line);
    }
  }
  const names = ({ value, link, own }: Said) => lettered(value) && value.length <= 40 && !/\d/.test(value) && !link && !own.closest('label');
  const paired = new Set<Said>();
  for (const line of lines) {
    if (line.cell || !line.value || line.link || paired.has(line)) continue;
    let box = line.own.parentElement;
    while (box && root.contains(box) && boxes.get(box)!.length < 2) box = box.parentElement;
    if (!box || !root.contains(box) || box.matches('ul, ol, tbody, table, body')) continue;
    // A link beside a value is something to do, unless it is the code of a record and the value itself.
    const plain = boxes.get(box)!.filter((each) => !each.link);
    const two = plain.length === 1 ? boxes.get(box)!.filter((each) => !each.link || /\d/.test(each.value)) : plain;
    const [first, second] = two;
    if (!first || !second || two.length !== 2 || paired.has(first) || paired.has(second)) continue;
    const [name, value] = names(first) && !(second.title && !first.title) ? [first, second] : !lettered(first.value) && names(second) ? [second, first] : [];
    if (!name || !value || value.title) continue;
    value.heading = name.value.replace(/\s*:$/, '');
    name.title = true;
    paired.add(name).add(value);
  }
  return lines.map(({ text, value, heading, title, link }) => ({
    text,
    // What a link alone says is where it leads, unless it names a record.
    value: link && heading === undefined && !/\d/.test(value) ? '' : value,
    ...(heading === undefined ? {} : { heading }),
    // A title with a figure in it says which record this is, or how it is.
    ...(title && !/\d/.test(value) ? { title } : {}),
  }));
}

// Everything the page shows as text, without the choices of its lists, and without the rows and cards
// that were just read if "apart" says so.
export function pageText(apart: boolean | void): string[] {
  const parts: string[] = [];
  const read = new Set<Element>(apart ? (window as any).__uiatlas.records : []);
  const walk = (parent: ParentNode, shown: boolean) => {
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE && shown) parts.push((node.textContent ?? '').replace(/\s+/g, ' '));
      if (!(node instanceof Element) || node.matches('script, style, noscript, template, select, datalist')) continue;
      if (read.has(node)) {
        parts.push('\n');
        continue;
      }
      const style = getComputedStyle(node);
      if (style.display === 'none' || (parent instanceof HTMLDetailsElement && !parent.open && !node.matches('summary'))) continue;
      const gap = style.display.startsWith('inline') || style.display === 'contents' ? '' : '\n';
      parts.push(gap);
      walk(node.shadowRoot ?? node, style.visibility !== 'hidden');
      parts.push(gap);
    }
  };
  walk(document.body, true);
  return parts.join('').split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

// What a form shows against each of its fields and as a whole, to tell what it did not accept.
export function formState(indices: number[]): { fields: { invalid: boolean; text: string; red: string[] }[]; lines: string[]; alerts: string[] } {
  const elements = indices.map((index) => (window as any).__uiatlas.elements[index] as HTMLInputElement);
  const box = elements[0]?.closest('form, dialog, [role=dialog], [role=alertdialog]') ?? document.body;
  const lines = (el: Element) =>
    ((el as HTMLElement).innerText ?? '')
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
  // Text in red is how most forms say what is wrong, whatever its words. A colour is read off a pixel,
  // since it may be written in any colour space.
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const reddish = (color: string) => {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b] = paint.getImageData(0, 0, 1, 1).data;
    return r! > 140 && g! < r! * 0.55 && b! < r! * 0.6;
  };
  const red = (el: Element) =>
    [...el.querySelectorAll('*')]
      .filter((each) => [...each.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim().length > 2) && reddish(getComputedStyle(each).color))
      .flatMap(lines);
  const fields = elements.map((el) => {
    let own: Element = el;
    // The radios of one group are one field, with what is said under them.
    const same = (other: HTMLInputElement) => other === el || (el.type === 'radio' && other.type === 'radio' && other.name === el.name);
    while (own.parentElement && own !== box && !elements.some((other) => !same(other) && own.parentElement!.contains(other))) own = own.parentElement;
    const invalid = el.getAttribute('aria-invalid') === 'true' || (el.validity ? !el.validity.valid : false);
    return { invalid, text: own === box ? '' : lines(own).join(' | '), red: own === box ? [] : red(own) };
  });
  const alerts = [...document.querySelectorAll('[role=alert]')].flatMap(lines);
  return { fields, lines: lines(box), alerts };
}

// Popups that float over the page, such as a calendar or a list left open. "mark" notes what floats
// before a field is given a value, "opened" tells what that brought up, and "covering" what lies
// over a control. Gives a place to click that closes a popup without doing anything else.
export function popups({ mode, element }: { mode: 'mark' | 'opened' | 'covering'; element?: Element | null }): {
  open: boolean;
  point?: { x: number; y: number } | undefined;
  // What held the field or the control is gone.
  lost: boolean;
} {
  const state = (window as any).__uiatlas as { floating?: WeakSet<Element>; before?: WeakSet<Element>; opener?: Element | null | undefined; holder?: Element };
  const HOLDER = 'dialog, [role=dialog], [role=alertdialog], [aria-modal=true], form, main';
  // What the middle of a control shows. Most often the control, and then nothing has to be looked for,
  // which matters since this is asked before every click.
  let over: Element | null = null;
  if (mode === 'covering' && element) {
    // Here rather than through the driver, which would wait for two more frames on every click.
    (element as Element & { scrollIntoViewIfNeeded?: () => void }).scrollIntoViewIfNeeded?.();
    const box = element.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
    if (!hit || element.contains(hit) || hit.contains(element)) return { open: false, lost: false };
    over = hit;
  }
  const floating = [...document.body.querySelectorAll('*')].filter((node) => {
    if (!/^(absolute|fixed)$/.test(getComputedStyle(node).position)) return false;
    if (!node.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
    const box = node.getBoundingClientRect();
    if (box.width < 60 || box.height < 60) return false;
    // Parts of the layout and messages are not popups, and a dialog that asks for something is one
    // to be used, not to be closed.
    // A dialog that announces what it shows, as some calendars do, is not a message.
    if (node.closest('nav, header, aside, footer, [role=status], [role=alert], [role=log], [aria-live]:not(dialog, [role=dialog]), [inert]')) return false;
    const calendar = node.querySelector('[role=grid], [role=listbox], table') !== null;
    if (node.matches('dialog, [role=alertdialog], [aria-modal=true], [role=dialog]') && !calendar && node.querySelector('input, textarea')) return false;
    return node.matches('[role=listbox], [role=grid]') || node.querySelector('button, a, td, [tabindex], [role=option], [role=gridcell], [role=menuitem], [role=slider], [role=spinbutton], [role=listbox], [role=grid]') !== null;
  });
  if (mode === 'mark') {
    state.floating = new WeakSet(floating);
    state.before = new WeakSet(document.body.querySelectorAll('*'));
    state.opener = element;
    state.holder = element?.closest(HOLDER) ?? document.body;
    return { open: false, lost: false };
  }
  const about = mode === 'covering' ? element : state.opener;
  const holder = mode === 'covering' ? (element?.closest(HOLDER) ?? document.body) : state.holder;
  const lost = !holder?.isConnected || !holder.checkVisibility({ visibilityProperty: true });
  if (!about) return { open: false, lost };
  const near = (node: Element) => {
    const [a, b] = [node.getBoundingClientRect(), about.getBoundingClientRect()];
    return a.left <= b.right + 24 && b.left <= a.right + 24 && a.top <= b.bottom + 24 && b.top <= a.bottom + 24;
  };
  let found: Element[];
  if (mode === 'covering') found = floating.filter((node) => node.contains(over) && !node.contains(about));
  else {
    found = floating.filter(
      (node) => !state.floating?.has(node) && !node.contains(about) && (near(node) || node.querySelector('[role=grid], [role=listbox]') !== null),
    );
  }
  if (!found.length || lost) return { open: found.length > 0, lost };
  const ACTS = 'a, button, input, select, textarea, label, summary, [role=button], [role=option], [role=menuitem], [role=tab], [role=checkbox], [role=radio], [role=switch], [onclick], [contenteditable=true]';
  // Where clicking cannot close what holds the field: inside its dialog, or inside the panel that
  // floats it, such as a drawer, and otherwise anywhere.
  let area = holder!.closest('dialog, [role=dialog], [role=alertdialog], [aria-modal=true]');
  for (let node: Element | null = holder!; node && node !== document.body && !area?.matches('dialog, [role]'); node = node.parentElement) {
    if (/^(absolute|fixed)$/.test(getComputedStyle(node).position)) area = node;
  }
  area ??= document.body;
  const spot = (x: number, y: number) => {
    const hit = document.elementFromPoint(x, y);
    if (!hit || floating.some((node) => !node.contains(about) && node.contains(hit))) return undefined;
    // Outside what holds the field only the backdrop that came with the popup is safe.
    const backdrop = () => mode === 'opened' && !hit.childElementCount && !state.before?.has(hit) && getComputedStyle(hit).position === 'fixed';
    if (!area!.contains(hit) && !backdrop()) return undefined;
    return hit.closest(ACTS) || getComputedStyle(hit).cursor === 'pointer' ? undefined : { x, y };
  };
  // A heading is the safest place; otherwise any spot of what holds the field that does nothing.
  for (const heading of area.querySelectorAll('h1, h2, h3, h4, [role=heading]')) {
    const box = heading.getBoundingClientRect();
    const point = box.width ? spot(box.x + 2, box.y + box.height / 2) : undefined;
    if (point) return { open: true, point, lost };
  }
  // Close to the field first.
  for (const part of new Set([holder!, area])) {
    const box = part.getBoundingClientRect();
    for (let y = Math.max(box.top, 0) + 4; y < Math.min(box.bottom, innerHeight); y += 16) {
      for (let x = Math.max(box.left, 0) + 4; x < Math.min(box.right, innerWidth); x += 24) {
        const point = spot(x, y);
        if (point) return { open: true, point, lost };
      }
    }
  }
  return { open: true, lost };
}
