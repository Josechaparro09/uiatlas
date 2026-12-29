import { html } from './dom.js';
import { week } from './week.js';
import { wizard } from './wizard.js';

const role = new URLSearchParams(location.search).get('role') ?? 'admin';
document.getElementById('account').textContent = `Account of ${role === 'admin' ? 'Marta' : 'Julian'}`;

const content = document.getElementById('content');
const pages = { '/': () => week(role), '/new': wizard };
const record = () => html(`<header><h1>Record</h1></header>`);
const show = () => content.replaceChildren(...(pages[location.pathname] ?? record)());
for (const link of document.querySelectorAll('nav a')) {
  link.addEventListener('click', (event) => {
    event.preventDefault();
    history.pushState(null, '', link.getAttribute('href') + location.search);
    show();
  });
}
show();
