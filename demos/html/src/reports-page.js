import { request } from './api.js';
import { button, el, field } from './dom.js';

const account = { plan: 'free' };

const HELP_ICON = `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6">
  <circle cx="10" cy="10" r="8" />
  <path d="M7.8 7.8a2.2 2.2 0 1 1 3.1 2c-.6.3-.9.7-.9 1.4M10 14v.4" />
</svg>`;

export function reportsPage(main) {
  let timer;
  const icon = el('span', {
    className: 'icon',
    tabIndex: 0,
    innerHTML: HELP_ICON,
    onclick: () => openHelp(),
    onkeydown: (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      openHelp();
    },
  });
  const closeHelp = () => {
    help.remove();
    icon.focus();
  };
  const close = button('Close help', closeHelp);
  const help = el(
    'section',
    { className: 'panel', 'aria-label': 'Help', onkeydown: (event) => event.key === 'Escape' && closeHelp() },
    el('p', {}, 'Pick a date and run the report to count active and inactive users.'),
    close,
  );
  const openHelp = () => {
    heading.after(help);
    close.focus();
  };

  const date = el('input', { type: 'date' });
  const result = el('div', { className: 'panel' });
  const run = button(
    'Run',
    async () => {
      clearTimeout(timer);
      result.remove();
      const report = await request('GET', `/api/reports?date=${encodeURIComponent(date.value)}`);
      timer = setTimeout(() => {
        const href = `data:text/csv,active,inactive%0A${report.active},${report.inactive}`;
        result.replaceChildren(
          el('p', {}, `${report.active} active and ${report.inactive} inactive users.`),
          el('a', { href, download: 'users-report.csv' }, 'Download'),
        );
        if (toolbar.isConnected) toolbar.after(result);
      }, 300);
    },
    { className: 'primary' },
  );

  const heading = el('h1', {}, 'Reports ', icon);
  const toolbar = el('div', { className: 'toolbar' }, field('Date', date), run);
  if (account.plan === 'pro') toolbar.append(button('Schedule', () => {}));
  main.append(heading, toolbar);
}
