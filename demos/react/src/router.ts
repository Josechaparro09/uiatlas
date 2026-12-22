import { useSyncExternalStore } from 'react';

export type Role = 'admin' | 'viewer';

export const currentRole = (): Role =>
  new URLSearchParams(location.search).get('role') === 'viewer' ? 'viewer' : 'admin';

export const hrefFor = (path: string) => (currentRole() === 'viewer' ? `${path}?role=viewer` : path);

export function navigate(path: string) {
  history.pushState(null, '', hrefFor(path));
  dispatchEvent(new PopStateEvent('popstate'));
}

function subscribe(onChange: () => void) {
  addEventListener('popstate', onChange);
  return () => removeEventListener('popstate', onChange);
}

export const usePath = () => useSyncExternalStore(subscribe, () => location.pathname);
