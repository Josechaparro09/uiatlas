import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';

export const USER_ROLES = ['Admin', 'Manager', 'Seller'] as const;

export interface User {
  id: string;
  name: string;
  email: string;
  role: (typeof USER_ROLES)[number];
  branch: string | null;
  active: boolean;
}

const SEED: User[] = [
  { id: '1', name: 'Ana Torres', email: 'ana@example.com', role: 'Admin', branch: null, active: true },
  { id: '2', name: 'Bruno Diaz', email: 'bruno@example.com', role: 'Manager', branch: null, active: true },
  { id: '3', name: 'Carla Mendez', email: 'carla@example.com', role: 'Seller', branch: 'North', active: true },
  { id: '4', name: 'Diego Ruiz', email: 'diego@example.com', role: 'Seller', branch: 'South', active: false },
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_BODY = 10_000;

export function usersApi(): Plugin {
  let users = structuredClone(SEED);
  let nextId = SEED.length + 1;
  let writes = 0;

  // Returns the cleaned fields, or a message saying what is wrong with them.
  function userFields(input: Record<string, unknown>, current?: User): Omit<User, 'id'> | string {
    const merged = { branch: null, active: true, ...current, ...input } as Record<string, unknown>;
    const { name, email, role, branch, active } = merged;
    if (typeof name !== 'string' || !name.trim()) return 'Name is required';
    if (typeof email !== 'string' || !EMAIL.test(email)) return 'A valid email is required';
    if (!USER_ROLES.includes(role as User['role'])) return 'Unknown role';
    if (branch !== null && typeof branch !== 'string') return 'Branch must be text';
    if (typeof active !== 'boolean') return 'Active must be true or false';
    return {
      name: name.trim(),
      email,
      role: role as User['role'],
      branch: role === 'Seller' ? branch : null,
      active,
    };
  }

  const emailTaken = (email: string, ownId?: string) =>
    users.some((user) => user.id !== ownId && user.email.toLowerCase() === email.toLowerCase());

  async function handle(method: string, url: URL, request: IncomingMessage): Promise<[number, unknown?]> {
    const route = url.pathname;
    if (route === '/__reset' && method === 'POST') {
      users = structuredClone(SEED);
      nextId = SEED.length + 1;
      writes = 0;
      return [204];
    }
    if (route === '/__stats' && method === 'GET') return [200, { writes }];
    if (method !== 'GET') writes++;

    if (route === '/users' && method === 'GET') return [200, users];
    if (route === '/reports' && method === 'GET') {
      const active = users.filter((user) => user.active).length;
      return [200, { date: url.searchParams.get('date') ?? '', active, inactive: users.length - active }];
    }
    if (route === '/users' && method === 'POST') {
      const fields = userFields(await readBody(request));
      if (typeof fields === 'string') return [400, { error: fields }];
      if (emailTaken(fields.email)) return [409, { error: 'That email is already in use' }];
      const user = { id: String(nextId++), ...fields };
      users.push(user);
      return [201, user];
    }
    if (route === '/users/bulk-deactivate' && method === 'POST') {
      const { ids } = await readBody(request);
      if (!Array.isArray(ids) || ids.length === 0) return [400, { error: 'Choose at least one user' }];
      if (!ids.every((id) => users.some((user) => user.id === id))) return [404, { error: 'User not found' }];
      for (const user of users) if (ids.includes(user.id)) user.active = false;
      return [200, users];
    }

    const id = /^\/users\/([^/]+)$/.exec(route)?.[1];
    const user = users.find((candidate) => candidate.id === id);
    if (id && (method === 'PATCH' || method === 'DELETE')) {
      if (!user) return [404, { error: 'User not found' }];
      if (method === 'DELETE') {
        users = users.filter((candidate) => candidate !== user);
        return [204];
      }
      const fields = userFields(await readBody(request), user);
      if (typeof fields === 'string') return [400, { error: fields }];
      if (emailTaken(fields.email, user.id)) return [409, { error: 'That email is already in use' }];
      return [200, Object.assign(user, fields)];
    }
    return [404, { error: 'Not found' }];
  }

  return {
    name: 'demo-users-api',
    configureServer(server) {
      server.middlewares.use('/api', (request: IncomingMessage, response: ServerResponse) => {
        const url = new URL(request.url ?? '/', 'http://localhost');
        const send = ([status, body]: [number, unknown?]) => {
          response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          response.end(body === undefined ? undefined : JSON.stringify(body));
        };
        handle(request.method ?? 'GET', url, request).then(send, () => send([400, { error: 'Invalid request body' }]));
      });
    },
  };
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  let text = '';
  for await (const chunk of request) {
    text += chunk;
    if (text.length > MAX_BODY) throw new Error('Body too large');
  }
  const body: unknown = JSON.parse(text);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Error('Expected an object');
  return body as Record<string, unknown>;
}
