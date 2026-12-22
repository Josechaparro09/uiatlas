import '../../shared/styles.css';
import { el } from './dom.js';
import { reportsPage } from './reports-page.js';
import { currentRole, hrefFor } from './router.js';
import { settingsPage } from './settings-page.js';
import { usersPage } from './users-page.js';

const pages = { '/users': usersPage, '/reports': reportsPage, '/settings': settingsPage };

function render() {
  const role = currentRole();
  const path = Object.hasOwn(pages, location.pathname) ? location.pathname : '/users';
  const links = [['/users', 'Users'], ['/reports', 'Reports']];
  if (role === 'admin') links.push(['/settings', 'Settings']);

  document.querySelector('nav').replaceChildren(
    ...links.map(([target, label]) =>
      el(
        'a',
        {
          href: hrefFor(target),
          ...(path === target ? { 'aria-current': 'page' } : {}),
          onclick: (event) => {
            if (event.ctrlKey || event.metaKey || event.shiftKey) return;
            event.preventDefault();
            history.pushState(null, '', hrefFor(target));
            render();
          },
        },
        label,
      ),
    ),
  );
  const main = document.querySelector('main');
  main.replaceChildren();
  pages[path](main, role);
}

addEventListener('popstate', render);
render();
