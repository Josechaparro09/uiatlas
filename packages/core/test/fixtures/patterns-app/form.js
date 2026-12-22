import { h } from '../vanilla-app/dom.js';

const field = (text, control) => h('div', {}, h('label', {}, text), control);
const textField = (text) => h('label', {}, text, h('input', {}));

export function form(created) {
  const email = h('input', { type: 'email' });
  const city = h('input', {});
  const undo = h('button', { type: 'button' }, 'Undo');
  const toast = h('p', {});
  if (created) toast.append(undo);
  return h('form', {}, h('label', {}, 'Email', email), field('City', city), textField('Phone'), toast);
}

const EXTRA = [['/c', 'Delta']];
const PAGES = [...EXTRA, window.admin && ['/d', 'Omega'], ...(window.admin ? [['/e', 'Sigma']] : [])].filter(Boolean);
if (window.admin) PAGES.push(['/f', 'Kappa']);
const ACTIONS = { archive: 'Archive all' };

export function menu() {
  for (const [path, title] of PAGES) h('a', { href: path }, title);
  return Object.entries(ACTIONS).map(([id, text]) => h('button', { id }, text));
}
