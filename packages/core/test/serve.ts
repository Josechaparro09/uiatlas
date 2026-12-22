// Serves a fixture folder on a free port and logs every request it receives.
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformWithOxc } from 'vite';

const TYPES: Record<string, string> = { html: 'text/html', js: 'text/javascript', ts: 'text/javascript', tsx: 'text/javascript' };

export interface FixtureServer {
  origin: string;
  log: string[];
  close: () => Promise<void>;
}

export type Handler = (request: IncomingMessage, response: ServerResponse) => boolean;

export const fixtureDir = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));

export async function serve(name?: string, handler?: Handler): Promise<FixtureServer> {
  const log: string[] = [];
  const server = createServer(async (request, response) => {
    log.push(`${request.method} ${request.url}`);
    if (handler?.(request, response)) return;
    const { pathname } = new URL(request.url!, 'http://fixture');
    const file = await read(name, pathname);
    response.writeHead(200, { 'content-type': TYPES[file.type] ?? 'text/plain' });
    response.end(file.body);
  });
  server.on('upgrade', (request, socket) => {
    log.push(`UPGRADE ${request.url}`);
    socket.destroy();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  return {
    origin: `http://127.0.0.1:${port}`,
    log,
    close: () =>
      new Promise((done) => {
        server.close(() => done());
        server.closeAllConnections();
      }),
  };
}

// Module paths may omit the extension; any other unknown path gets the app shell.
async function read(name: string | undefined, pathname: string) {
  if (!name) return { type: 'txt', body: 'ok' };
  for (const candidate of [pathname, `${pathname}.ts`, `${pathname}.tsx`]) {
    const type = candidate.split('.').at(-1)!;
    const body = await readFile(join(fixtureDir(name), candidate), 'utf8').catch(() => undefined);
    if (body === undefined) continue;
    if (type !== 'ts' && type !== 'tsx') return { type, body };
    const jsx = { runtime: 'classic' as const, pragma: 'h' };
    return { type, body: (await transformWithOxc(body, candidate, { jsx })).code };
  }
  return { type: 'html', body: await readFile(join(fixtureDir(name), 'index.html'), 'utf8') };
}
