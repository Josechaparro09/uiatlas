import type { MouseEvent } from 'react';
import { ReportsPage } from './ReportsPage.tsx';
import { currentRole, hrefFor, navigate, usePath } from './router.ts';
import { SettingsPage } from './SettingsPage.tsx';
import { UsersPage } from './UsersPage.tsx';

export function App() {
  const path = usePath();
  const role = currentRole();
  const page = path === '/reports' || path === '/settings' ? path : '/users';

  function follow(event: MouseEvent, target: string) {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    navigate(target);
  }

  const links = [
    ['/users', 'Users'],
    ['/reports', 'Reports'],
    ...(role === 'admin' ? [['/settings', 'Settings']] : []),
  ] as [string, string][];

  return (
    <>
      <header>
        <nav aria-label="Main">
          {links.map(([target, label]) => (
            <a
              key={target}
              href={hrefFor(target)}
              aria-current={page === target ? 'page' : undefined}
              onClick={(event) => follow(event, target)}
            >
              {label}
            </a>
          ))}
        </nav>
      </header>
      <main>
        {page === '/users' && <UsersPage role={role} />}
        {page === '/reports' && <ReportsPage />}
        {page === '/settings' && <SettingsPage role={role} />}
      </main>
    </>
  );
}
