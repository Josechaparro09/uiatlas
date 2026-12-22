import { useState, type SubmitEvent } from 'react';
import { USER_ROLES } from '../../shared/api.ts';
import type { User } from './api.ts';
import { Dialog } from './Dialog.tsx';

export type UserFields = Pick<User, 'name' | 'email' | 'role' | 'branch'>;

interface Props {
  title: string;
  initial?: User;
  onSave: (fields: UserFields) => Promise<void>;
  onClose: () => void;
}

export function UserFormDialog({ title, initial, onSave, onClose }: Props) {
  const [name, setName] = useState(initial?.name ?? '');
  const [email, setEmail] = useState(initial?.email ?? '');
  const [role, setRole] = useState<User['role']>(initial?.role ?? 'Manager');
  const [branch, setBranch] = useState(initial?.branch ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const valid = name.trim() !== '' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!valid || saving) return;
    setSaving(true);
    try {
      await onSave({ name, email, role, branch: role === 'Seller' ? branch : null });
    } catch (problem) {
      setError((problem as Error).message);
      setSaving(false);
    }
  }

  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <label>
          Name
          <input value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          Email
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label>
          Role
          <select value={role} onChange={(event) => setRole(event.target.value as User['role'])}>
            {USER_ROLES.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </select>
        </label>
        {role === 'Seller' && (
          <label>
            Branch
            <input value={branch} onChange={(event) => setBranch(event.target.value)} />
          </label>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="buttons">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary" disabled={!valid || saving}>
            Save
          </button>
        </div>
      </form>
    </Dialog>
  );
}
