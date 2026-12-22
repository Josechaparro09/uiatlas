import { button, el } from './dom.js';

export function settingsPage(main, role) {
  main.append(el('h1', {}, 'Settings'));
  if (role !== 'admin') {
    main.append(el('p', {}, 'You do not have access'));
    return;
  }

  const status = el('p', { role: 'status' });
  const confirm = button(
    'Confirm reset',
    () => {
      confirm.remove();
      status.textContent = 'Settings were restored to their defaults.';
    },
    { className: 'danger' },
  );
  const actions = el('div', { className: 'toolbar' });
  actions.append(
    button(
      'Reset',
      () => {
        status.textContent = '';
        actions.append(confirm);
        confirm.focus();
      },
      { className: 'danger' },
    ),
  );
  const panel = el('section', { className: 'panel', 'aria-label': 'Advanced' }, el('p', {}, 'Restore every setting to its default value.'), actions);
  const toggle = button(
    'Advanced',
    () => {
      if (panel.isConnected) panel.remove();
      else toggle.after(panel);
      toggle.setAttribute('aria-expanded', String(panel.isConnected));
    },
    { 'aria-expanded': 'false' },
  );
  main.append(toggle, status);
}
