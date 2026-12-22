// Code that runs inside the explored page. Each function is sent to the browser on its own,
// so it may only use what it is given.
import type { Kind } from '../kinds.ts';

export interface Seen {
  index: number;
  kind: Kind;
  name: string | null;
  disabled: boolean;
  message: boolean;
  layer: string | null;
  // Set for controls repeated in table rows or list items: the same place in each item.
  group: string | null;
  // The form or dialog whose fields belong to this control.
  form: string | null;
  inputType: string | null;
  options: { label: string; selected: boolean }[] | null;
  href: string | null;
  locator: string;
}

export interface Tables {
  roleKinds: Record<string, Kind>;
  inputKinds: Record<string, Kind | null>;
  tagKinds: Record<string, Kind>;
}

// Installed before the page's own scripts: notes what is clickable, what is still going to happen
// and every status message, including ones that disappear again.
export function watch() {
  const state = {
    changed: performance.now(),
    timers: new Set<number>(),
    clickable: new WeakSet<EventTarget>(),
    messages: new Set<string>(),
    elements: [] as Element[],
  };
  (window as any).__uiatlas = state;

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

  new MutationObserver(() => {
    state.changed = performance.now();
    for (const node of document.querySelectorAll('[role=status], [role=alert]')) {
      const text = node.textContent?.replace(/\s+/g, ' ').trim();
      if (text && text.length <= 200 && node.getClientRects().length) state.messages.add(text);
    }
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
}

export function collect({ roleKinds, inputKinds, tagKinds }: Tables): { title: string; controls: Seen[]; messages: string[] } {
  const state = (window as any).__uiatlas as { clickable: WeakSet<Element>; messages: Set<string>; elements: Element[] };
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
    return !el.closest('[aria-hidden="true"], [inert]');
  };

  const textOf = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
    if (!(node instanceof Element)) return '';
    if (node.matches('script, style, svg, select, input, textarea, [aria-hidden="true"]')) return '';
    if (node !== document.body && getComputedStyle(node).display === 'none') return '';
    const label = node.getAttribute('aria-label') ?? (node instanceof HTMLImageElement ? node.alt : null);
    if (label) return ` ${label} `;
    const children = node instanceof HTMLSlotElement && node.assignedNodes().length ? node.assignedNodes() : (node.shadowRoot ?? node).childNodes;
    const inline = getComputedStyle(node).display.startsWith('inline');
    const text = [...children].map(textOf).join('');
    return inline ? text : ` ${text} `;
  };

  const referenced = (el: Element) =>
    clean(
      (el.getAttribute('aria-labelledby') ?? '')
        .split(/\s+/)
        .map((id) => (el.getRootNode() as Document).getElementById?.(id)?.textContent ?? '')
        .join(' '),
    );

  const nameOf = (el: Element, fromContent: boolean) => {
    const labels = [...((el as HTMLInputElement).labels ?? [])].map(textOf).join(' ');
    const button = el instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(el.type);
    return (
      referenced(el) ||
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

  const nativeKind = (el: Element): Kind | null => {
    const role = el.getAttribute('role');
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
  const holdsControls = new Set<Element>();
  for (const el of natives.keys()) for (let node = parentOf(el); node; node = parentOf(node)) holdsControls.add(node);

  // Elements that act as controls without saying so.
  const clickableKind = (el: Element): Kind | null => {
    if (!(el instanceof HTMLElement) || el.matches('body, html, form, label, dialog, svg *')) return null;
    if (holdsControls.has(el) || above(el, 'button, a[href], summary, label, [role=button], [role=link]')) return null;
    const pointer = getComputedStyle(el).cursor === 'pointer';
    const parent = parentOf(el);
    const starts = pointer && !(parent && getComputedStyle(parent).cursor === 'pointer');
    if (starts || el.onclick || state.clickable.has(el)) return 'button';
    return el.tabIndex >= 0 && el.hasAttribute('tabindex') ? 'other' : null;
  };

  const pathOf = (el: Element): string => {
    const steps: string[] = [];
    let node: Element | null = el;
    while (node && node !== document.body) {
      const same: Element[] = [...((node.parentNode as ParentNode | null)?.children ?? [])].filter((item) => item.localName === node!.localName);
      steps.unshift(same.length > 1 ? `${node.localName}:nth-of-type(${same.indexOf(node) + 1})` : node.localName);
      if (!node.parentElement && (node.getRootNode() as ShadowRoot).host) steps.unshift('>>');
      node = parentOf(node);
    }
    return steps.join(' > ').replaceAll('> >> >', '>>');
  };

  const layerOf = (el: Element) => {
    const box = above(el, 'dialog, [role=dialog], [role=alertdialog], [role=menu], [aria-modal=true]');
    if (!box) return null;
    const heading = box.querySelector('h1, h2, h3, h4, [role=heading]');
    const fallback = box.getAttribute('role') === 'menu' ? 'menu' : 'dialog';
    return referenced(box) || clean(box.getAttribute('aria-label')) || clean(heading?.textContent) || fallback;
  };

  // Rows of a table, and list items that hold more than the control itself, repeat one control.
  const groupOf = (el: Element, kind: Kind, name: string | null) => {
    const item = above(el, 'tbody > tr, li, [role=listitem], [role=row]');
    if (!item || item.querySelector(':scope > th:only-child, :scope > [role=columnheader]')) return null;
    const row = item.matches('tr, [role=row]');
    if (!row && clean(textOf(item)) === (name ?? '')) return null;
    const container = above(el, 'table, ul, ol, [role=table], [role=grid], [role=list]') ?? parentOf(item)!;
    const peers = [...item.querySelectorAll('*')].filter((other) => natives.get(other) === kind);
    const cell = above(el, 'td, th, [role=cell], [role=gridcell]');
    const column = cell ? [...cell.parentElement!.children].indexOf(cell) : 0;
    return `${pathOf(container)}|${column}|${Math.max(peers.indexOf(el), 0)}`;
  };

  const controls: Seen[] = [];
  state.elements = [];
  for (const el of all) {
    let target: Element = el;
    let kind = natives.get(el) ?? clickableKind(el);
    // A styled label often stands in for a hidden checkbox or file field.
    if (el instanceof HTMLLabelElement && el.control && !visible(el.control)) kind = natives.get(el.control) ?? null;
    if (!kind || !visible(target)) continue;
    const role = el.getAttribute('role');
    const message = role === 'status' || role === 'alert';
    const field = el instanceof HTMLLabelElement ? el.control! : el;
    const fromContent = ['button', 'link', 'menuitem', 'other'].includes(kind) || /^(checkbox|switch)$/.test(role ?? '') || el !== field;
    const content = fromContent && !field.matches('input, select, textarea');
    const name = el !== field ? clean(textOf(el)) || nameOf(field, false) : nameOf(el, content);
    if (message && !name) continue;
    const box = above(el, 'form, dialog, [role=dialog], [role=alertdialog]');
    controls.push({
      index: state.elements.length,
      kind,
      name: name && name.slice(0, 200),
      disabled: field.matches(':disabled, [aria-disabled="true"]'),
      message,
      layer: layerOf(el),
      group: groupOf(el, kind, name),
      form: box ? pathOf(box) : null,
      inputType: field instanceof HTMLInputElement ? field.type : null,
      options:
        field instanceof HTMLSelectElement
          ? [...field.options].filter((option) => !option.disabled).map((option) => ({ label: clean(option.label), selected: option.selected }))
          : null,
      href: el instanceof HTMLAnchorElement && el.hasAttribute('href') && !el.hasAttribute('download') ? el.href : null,
      locator: pathOf(el),
    });
    state.elements.push(target);
  }
  const heading = clean(document.querySelector('h1')?.textContent);
  return { title: heading || clean(document.title), controls, messages: [...state.messages] };
}
