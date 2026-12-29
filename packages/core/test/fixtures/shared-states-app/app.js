const STATUSES = ['new', 'triaged', 'assigned', 'scheduled', 'in_progress', 'awaiting_approval', 'completed', 'cancelled'];
const section = document.querySelector('section');
const role = new URL(location.href).searchParams.get('role') ?? sessionStorage.getItem('role') ?? 'clerk';
sessionStorage.setItem('role', role);
const label = (status) => status[0].toUpperCase() + status.slice(1).replace('_', ' ');
const buildings = { b1: 'Alder House', b2: 'Cedar Wharf' };
// Eight states over thirteen orders; the one that waits for approval comes late.
const orders = [0, 1, 0, 2, 3, 0, 4, 1, 6, 7, 0, 5, 1].map((state, at) => ({ id: `WO-${101 + at}`, building: at % 2 ? 'b2' : 'b1', status: STATUSES[state] }));
let menu;

const [, page, id] = location.pathname.split('/');
if (page === 'orders' && id) {
  const order = orders.find((item) => item.id === id);
  section.innerHTML = `
    <nav aria-label="Breadcrumbs"><ol><li><a href="/">All orders</a></li><li><a href="/orders/${id}">${id}</a></li></ol></nav>
    <p><a href="/buildings/${order.building}">${buildings[order.building]}</a></p>
    <div role="tablist"><button type="button" role="tab" aria-selected="true">Summary</button><button type="button" role="tab" aria-selected="false">Costs</button></div>
    <div role="tabpanel" hidden>${order.status === 'awaiting_approval' ? '<button type="button" id="approve">Approve cost</button>' : ''}</div>
    <button type="button" id="note">Add note</button>
    <dialog aria-label="Note for ${id}"><label>Note <textarea></textarea></label><button type="button" id="keep">Keep note</button></dialog>`;
  const dialog = section.querySelector('dialog');
  const [summary, costs] = section.querySelectorAll('[role=tab]');
  const select = (other) => {
    section.querySelector('[role=tabpanel]').hidden = !other;
    summary.setAttribute('aria-selected', String(!other));
    costs.setAttribute('aria-selected', String(other));
  };
  summary.onclick = () => select(false);
  costs.onclick = () => select(true);
  section.querySelector('#note').onclick = () => dialog.showModal();
  section.querySelector('#keep').onclick = () => dialog.close();
} else if (page === 'buildings' && id) {
  section.innerHTML = `<h1>${buildings[id]}</h1><button type="button">Edit building</button>`;
} else if (page === 'contractors') {
  section.innerHTML = `
    <div role="tablist"><button type="button" role="tab" aria-selected="true">Approved</button><button type="button" role="tab" aria-selected="false">Suspended</button></div>
    <table><thead><tr><th>Company</th><th></th></tr></thead><tbody></tbody></table>`;
  const tabs = [...section.querySelectorAll('[role=tab]')];
  const items = [['Record renewal'], ['Reactivate']];
  const companies = [['Northside', 'Vertex'], ['Kiln Lane']];
  const show = (tab) => {
    menu?.remove();
    tabs.forEach((button, at) => button.setAttribute('aria-selected', String(at === tab)));
    section.querySelector('tbody').innerHTML = companies[tab].map((name) => `<tr><td>${name}</td><td><button type="button" aria-haspopup="menu">Actions</button></td></tr>`).join('');
    for (const button of section.querySelectorAll('tbody button')) {
      button.onclick = () => {
        menu?.remove();
        menu = document.createElement('div');
        menu.setAttribute('role', 'menu');
        menu.setAttribute('aria-label', `Actions for ${button.closest('tr').firstChild.textContent}`);
        menu.innerHTML = items[tab].map((item) => `<button type="button" role="menuitem">${item}</button>`).join('');
        document.body.append(menu);
      };
    }
  };
  tabs.forEach((button, at) => (button.onclick = () => show(at)));
  show(0);
} else {
  // A manager sees the newest first.
  const shown = role === 'manager' ? [...orders].reverse() : orders;
  section.innerHTML = `<h1>Orders</h1><table><thead><tr><th>Order</th><th>Building</th><th>Status</th></tr></thead><tbody>${shown
    .map((order) => `<tr><td><a href="/orders/${order.id}">${order.id}</a></td><td>${buildings[order.building]}, unit ${order.id.slice(-1)}</td><td>${label(order.status)}</td></tr>`)
    .join('')}</tbody></table>`;
}
