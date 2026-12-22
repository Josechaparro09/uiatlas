export const currentRole = () => (new URLSearchParams(location.search).get('role') === 'viewer' ? 'viewer' : 'admin');

export const hrefFor = (path) => (currentRole() === 'viewer' ? `${path}?role=viewer` : path);
