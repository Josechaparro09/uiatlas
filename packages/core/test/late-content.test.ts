import type { Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { explore, launchBrowser } from '../src/index.ts';
import { project } from './project.ts';
import { serve } from './serve.ts';

let browser: Browser;
beforeAll(async () => {
  browser = await launchBrowser();
});
afterAll(() => browser.close());

// A frame with a link, and a form that is drawn later: at once the first time, then only after a
// wait that no watched timer covers.
const page = `<!doctype html><title>Late</title><a href="/">Home</a><main>Loading</main><script>
  fetch('/delay').then((r) => r.text()).then((delay) => setTimeout(() => {
    document.querySelector('main').innerHTML = '<button id="open">Open list</button>';
    document.querySelector('#open').onclick = (event) => event.target.insertAdjacentHTML('afterend', '<button>Add item</button>');
  }, Number(delay)));
</script>`;

test('a control that takes a while to show again is waited for', async () => {
  let asked = 0;
  const server = await serve(undefined, (request, response) => {
    const delay = request.url === '/delay';
    response.writeHead(200, { 'content-type': delay ? 'text/plain' : 'text/html' });
    response.end(delay ? (asked++ ? '1500' : '0') : page);
    return true;
  });
  const result = await explore(project(process.cwd(), { baseUrl: server.origin }), { browser });
  await server.close();
  expect(result.controls.map((control) => control.name)).toContain('Add item');
}, 60_000);

// As a framework that holds back what replaces its placeholder, by a wait that no watched timer covers.
const held = `<!doctype html><title>Held</title><a href="/">Home</a><main>Loading</main><script>
  const from = performance.now();
  const show = () => (performance.now() - from < 350 ? requestAnimationFrame(show) : (document.querySelector('main').innerHTML = '<button>New order</button>'));
  show();
</script>`;

test('what is shown a moment after the first look at a route is found', async () => {
  const server = await serve(undefined, (request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(held);
    return true;
  });
  const result = await explore(project(process.cwd(), { baseUrl: server.origin }), { browser });
  await server.close();
  expect(result.controls.map((control) => control.name)).toContain('New order');
}, 60_000);
