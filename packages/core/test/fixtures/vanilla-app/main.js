import { h, makeButton } from './dom.js';

const app = document.getElementById('app');
const note = h('div', {});

const later = () => {
  setTimeout(() => app.append(makeButton('Late arrival')), 700);
};

app.append(
  makeButton('Save', () => {
    note.setAttribute('role', 'status');
    note.textContent = 'Saved';
  }),
  makeButton('Load later', later),
  h('div', { class: 'card', onClick: () => app.append(makeButton('Close card')) }, 'Open card'),
  note,
);

const host = h('div', {});
host.attachShadow({ mode: 'open' }).innerHTML = '<button type="button">Inside shadow</button>';
app.append(host);

const list = document.createElement('ul');
list.innerHTML = [1, 2, 3].map((n) => `<li><button type="button">Remove</button> row ${n}</li>`).join('');
app.append(list);

const icon = document.createElement('button');
icon.type = 'button';
icon.innerHTML = '<svg width="10" height="10"></svg>';
app.append(icon);

if (window.neverTrue) {
  app.append(makeButton('Secret'));
}
