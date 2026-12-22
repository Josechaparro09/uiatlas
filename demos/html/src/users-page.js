import { request } from './api.js';
import { openDialog } from './dialog.js';
import { button, el, field } from './dom.js';
import { exportMenu } from './export-menu.js';
import { openUserForm } from './user-form.js';

export function usersPage(main, role) {
  const admin = role === 'admin';
  const selected = new Set();
  const rows = new Map();
  let users = [];
  let createdId = null;

  const search = el('input', { oninput: () => draw() });
  const bulk = button('Deactivate selected', () => confirmDeactivation(users.filter((user) => selected.has(user.id)), true), {
    className: 'danger',
  });
  const newUser = button(
    'New user',
    () =>
      openUserForm('New user', undefined, async (fields, close) => {
        const user = await request('POST', '/api/users', fields);
        await load();
        close();
        announce(`${user.name} was created.`, user.id);
      }),
    { className: 'primary' },
  );
  const status = el('p', { role: 'status' });
  const notice = el('div', { className: 'notice' }, status);
  const undo = button('Undo', async () => {
    await request('DELETE', `/api/users/${createdId}`);
    await load();
    announce('The new user was removed.');
    newUser.focus();
  });
  const body = el('tbody');
  const headings = ['Select', 'Name', 'Email', 'Role', 'Status', 'Actions'].map((text) => el('th', {}, text));
  const empty = el(
    'div',
    { className: 'panel' },
    el('p', {}, 'No users match your search.'),
    button('Clear search', () => {
      search.value = '';
      draw();
      search.focus();
    }),
  );
  const toolbar = el('div', { className: 'toolbar' }, field('Search users', search), exportMenu((format) => announce(`The ${format} export is ready.`)));
  if (admin) toolbar.append(newUser);
  const table = el('table', {}, el('thead', {}, el('tr', {}, ...headings)), body);
  main.append(el('h1', {}, 'Users'), toolbar, notice, table);

  function announce(text, undoId = null) {
    status.textContent = text;
    createdId = undoId;
    if (undoId) notice.append(undo);
    else undo.remove();
  }

  // Rows are kept and updated in place so that focus stays on the button that opened a dialog.
  function row(id) {
    if (rows.has(id)) return rows.get(id);
    const current = () => users.find((user) => user.id === id);
    const describedBy = { 'aria-describedby': `user-${id}` };
    const checkbox = el('input', {
      type: 'checkbox',
      onchange: () => {
        if (checkbox.checked) selected.add(id);
        else selected.delete(id);
        draw();
      },
    });
    const edit = button(
      'Edit',
      () =>
        openUserForm('Edit user', current(), async (fields, close) => {
          await request('PATCH', `/api/users/${id}`, fields);
          await load();
          close();
          announce('Changes were saved.');
        }),
      describedBy,
    );
    const deactivate = button('Deactivate', () => confirmDeactivation([current()], false), {
      className: 'danger',
      ...describedBy,
    });
    const cells = [el('td', { id: `user-${id}` }), el('td'), el('td'), el('td')];
    const actions = el('td', { className: 'actions' }, edit);
    const node = el('tr', {}, el('td', {}, checkbox), ...cells, actions);
    const entry = {
      node,
      update(user) {
        const [name, email, userRole, state] = cells;
        name.textContent = user.name;
        email.textContent = user.email;
        userRole.textContent = user.branch ? `${user.role}, ${user.branch}` : user.role;
        state.textContent = user.active ? 'Active' : 'Inactive';
        checkbox.setAttribute('aria-label', `Select ${user.name}`);
        checkbox.checked = selected.has(id);
        if (admin && user.active) actions.append(deactivate);
        else deactivate.remove();
      },
    };
    rows.set(id, entry);
    return entry;
  }

  function draw() {
    const needle = search.value.trim().toLowerCase();
    const matches = users.filter((user) => `${user.name} ${user.email}`.toLowerCase().includes(needle));
    const nodes = matches.map((user) => {
      const entry = row(user.id);
      entry.update(user);
      return entry.node;
    });
    for (const child of [...body.children]) if (!nodes.includes(child)) child.remove();
    nodes.forEach((node, index) => {
      if (body.children[index] !== node) body.insertBefore(node, body.children[index] ?? null);
    });
    if (admin && selected.size > 0) newUser.before(bulk);
    else bulk.remove();
    if (users.length > 0 && matches.length === 0) table.after(empty);
    else empty.remove();
  }

  async function load() {
    users = await request('GET', '/api/users');
    draw();
  }

  function confirmDeactivation(targets, isBulk) {
    const confirm = async () => {
      const ids = targets.map((user) => user.id);
      if (isBulk) await request('POST', '/api/users/bulk-deactivate', { ids });
      else await request('PATCH', `/api/users/${ids[0]}`, { active: false });
      selected.clear();
      await load();
      close();
      announce(isBulk ? `${ids.length} users were deactivated.` : `${targets[0].name} was deactivated.`);
      search.focus();
    };
    const close = openDialog(
      'Deactivate?',
      el('p', {}, `${targets.map((user) => user.name).join(', ')} will no longer be able to sign in.`),
      el('div', { className: 'buttons' }, button('Keep active', () => close()), button('Yes, deactivate', confirm, { className: 'danger' })),
    );
  }

  load();
}
