import { combobox } from './combobox.js';
import { html } from './dom.js';
import { customers } from './names.js';

// The administrator sees one column more.
const table = (admin) => {
  const row = (order) =>
    `<tr><td>${order}</td>${admin ? '<td><button type="button">Edit cost</button></td>' : ''}<td><button type="button">Archive</button></td></tr>`;
  return `<table><thead><tr><th>Order</th>${admin ? '<th>Cost</th>' : ''}<th></th></tr></thead>
    <tbody>${row('A-1')}${row('A-2')}</tbody></table>`;
};

export const render = () => {
  const admin = new URLSearchParams(location.search).get('role') !== 'viewer';
  const nodes = html(`
    <h1>Orders</h1>
    <button type="button">Help</button>
    <label for="status">Status</label>
    <button type="button" role="combobox" id="status">All</button>
    <button type="button" role="combobox" id="customer">Choose one</button>
    <label for="due">Due</label>
    <button type="button">Save</button>
    <p></p>
    ${table(admin)}`);
  const [, , , status, customer, , save, extra] = nodes;
  customer.setAttribute('aria-label', 'Customer');
  combobox(status, ['All', 'Open', 'Done'], (label) => {
    extra.innerHTML = label === 'All' ? '' : '<button type="button">Clear filter</button>';
  });
  combobox(customer, customers);
  save.addEventListener('click', () => fetch('/api/orders', { method: 'POST' }));
  return nodes;
};
