// Keeps a browser context from reaching anything the config does not allow.
import type { BrowserContext, Route } from 'playwright';
import type { Project } from '../config.ts';

export interface Blocked {
  method: string;
  url: string;
  reason: 'origin not allowed' | 'writes are blocked' | 'streams cannot be checked';
  count: number;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const CACHED = new Set(['script', 'stylesheet', 'image', 'font']);

export class BlockedLog {
  #entries = new Map<string, Blocked>();
  add(method: string, url: string, reason: Blocked['reason']) {
    const key = `${method} ${url} ${reason}`;
    const entry = this.#entries.get(key) ?? { method, url, reason, count: 0 };
    entry.count++;
    this.#entries.set(key, entry);
  }
  list(): Blocked[] {
    return [...this.#entries].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, entry]) => entry);
  }
}

export const allowedOrigins = (project: Project) => new Set(project.allow.map((value) => new URL(value).origin));

export async function guard(
  context: BrowserContext,
  project: Project,
  log: BlockedLog,
  cache: Map<string, CachedResponse>,
  // Awaited before anything that may change the app's data is passed on.
  beforeWrite?: () => Promise<void>,
) {
  const allowed = allowedOrigins(project);
  const readOnly = project.writes === 'block';

  await context.route('**/*', (route) =>
    handle(route).catch(() => route.abort().catch(() => {})),
  );
  await context.routeWebSocket(/.*/, (socket) => {
    const address = new URL(socket.url());
    address.protocol = address.protocol === 'wss:' ? 'https:' : 'http:';
    if (!allowed.has(address.origin)) {
      log.add('WEBSOCKET', socket.url(), 'origin not allowed');
      void socket.close();
      return;
    }
    const server = socket.connectToServer();
    // Setting a handler stops messages from being passed on by themselves.
    if (readOnly) socket.onMessage(() => log.add('WEBSOCKET', socket.url(), 'writes are blocked'));
    else if (beforeWrite) {
      // One after another, so that messages keep their order.
      let sent = Promise.resolve();
      socket.onMessage((message) => {
        sent = sent.then(async () => {
          // Keep-alives of development servers change nothing.
          if (!/ping/i.test(String(message).slice(0, 40))) await beforeWrite();
          server.send(message);
        });
        sent.catch(() => {});
      });
    }
  });
  // These send data without a request the routes above could see.
  await context.addInitScript(() => {
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) {
      Reflect.deleteProperty(window, name);
    }
  });

  async function handle(route: Route) {
    const request = route.request();
    let method = request.method();
    let url = request.url();
    const refuse = async (reason: Blocked['reason']) => {
      log.add(method, url, reason);
      await route.abort('blockedbyclient');
    };
    if (!allowed.has(new URL(url).origin)) return refuse('origin not allowed');
    if (readOnly && !SAFE_METHODS.has(method)) return refuse('writes are blocked');
    if (request.resourceType() === 'eventsource') return refuse('streams cannot be checked');
    if (!SAFE_METHODS.has(method)) await beforeWrite?.();

    const cacheable = method === 'GET' && CACHED.has(request.resourceType());
    const hit = cacheable ? cache.get(url) : undefined;
    if (hit) return route.fulfill(hit);

    // The browser does not ask again after a redirect, so each hop is followed and checked here.
    let response = await route.fetch({ maxRedirects: 0 });
    for (let hop = 0; hop < 5; hop++) {
      const location = response.headers()['location'];
      if (response.status() < 300 || response.status() >= 400 || !location) break;
      url = new URL(location, url).href;
      if (![307, 308].includes(response.status())) method = 'GET';
      if (!allowed.has(new URL(url).origin)) return refuse('origin not allowed');
      if (request.isNavigationRequest()) {
        // A fresh navigation shows the right address and is checked like any other.
        const target = url.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
        return route.fulfill({ contentType: 'text/html', body: `<meta http-equiv="refresh" content="0;url=${target}">` });
      }
      response = await route.fetch({ url, method, maxRedirects: 0 });
    }
    if (!cacheable) return route.fulfill({ response });
    const stored = { status: response.status(), headers: response.headers(), body: await response.body() };
    cache.set(request.url(), stored);
    return route.fulfill(stored);
  }
}

export interface CachedResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}
