import { openDialog } from './dialog.js';
import { button, el, field } from './dom.js';

const ROLES = ['Admin', 'Manager', 'Seller'];

export function openUserForm(title, initial, onSave) {
  const name = el('input', { value: initial?.name ?? '' });
  const email = el('input', { type: 'email', value: initial?.email ?? '' });
  const role = el('select', {}, ...ROLES.map((option) => el('option', {}, option)));
  role.value = initial?.role ?? 'Manager';
  const branch = el('input', { value: initial?.branch ?? '' });
  const branchField = field('Branch', branch);
  const error = el('p', { className: 'error', role: 'alert', hidden: true });
  const save = el('button', { type: 'submit', className: 'primary' }, 'Save');
  const buttons = el('div', { className: 'buttons' }, button('Cancel', () => close()), save);
  let saving = false;

  const valid = () => name.value.trim() !== '' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value);
  const refresh = () => {
    save.disabled = !valid() || saving;
    if (role.value !== 'Seller') branchField.remove();
    else if (!branchField.isConnected) error.before(branchField);
  };

  const form = el(
    'form',
    {
      noValidate: true,
      oninput: refresh,
      onsubmit: async (event) => {
        event.preventDefault();
        if (!valid() || saving) return;
        saving = true;
        refresh();
        try {
          const fields = { name: name.value, email: email.value, role: role.value };
          await onSave({ ...fields, branch: role.value === 'Seller' ? branch.value : null }, () => close());
        } catch (problem) {
          error.textContent = problem.message;
          error.hidden = false;
          saving = false;
          refresh();
        }
      },
    },
    field('Name', name),
    field('Email', email),
    field('Role', role),
    error,
    buttons,
  );
  refresh();
  const close = openDialog(title, form);
}
