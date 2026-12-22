import { useEffect, useRef, useState } from 'react';
import { request, type User } from './api.ts';
import { Dialog } from './Dialog.tsx';
import { ExportMenu } from './ExportMenu.tsx';
import type { Role } from './router.ts';
import { UserFormDialog, type UserFields } from './UserFormDialog.tsx';

type Open = { type: 'create' } | { type: 'edit'; user: User } | { type: 'deactivate'; users: User[]; bulk: boolean };

export function UsersPage({ role }: { role: Role }) {
  const [users, setUsers] = useState<User[]>([]);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [open, setOpen] = useState<Open | null>(null);
  const [message, setMessage] = useState('');
  const [createdId, setCreatedId] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  const admin = role === 'admin';

  const load = async () => setUsers(await request<User[]>('GET', '/api/users'));
  useEffect(() => {
    load();
  }, []);

  const needle = query.trim().toLowerCase();
  const matches = users.filter((user) => `${user.name} ${user.email}`.toLowerCase().includes(needle));

  function announce(text: string, undoId: string | null = null) {
    setMessage(text);
    setCreatedId(undoId);
  }

  async function create(fields: UserFields) {
    const user = await request<User>('POST', '/api/users', fields);
    await load();
    setOpen(null);
    announce(`${user.name} was created.`, user.id);
  }

  async function edit(id: string, fields: UserFields) {
    await request('PATCH', `/api/users/${id}`, fields);
    await load();
    setOpen(null);
    announce('Changes were saved.');
  }

  async function deactivate(targets: User[], bulk: boolean) {
    const ids = targets.map((user) => user.id);
    if (bulk) await request('POST', '/api/users/bulk-deactivate', { ids });
    else await request('PATCH', `/api/users/${ids[0]}`, { active: false });
    await load();
    setOpen(null);
    setSelected([]);
    announce(bulk ? `${ids.length} users were deactivated.` : `${targets[0]!.name} was deactivated.`);
    search.current!.focus();
  }

  async function undo() {
    await request('DELETE', `/api/users/${createdId}`);
    await load();
    announce('The new user was removed.');
    newButton.current?.focus();
  }

  return (
    <>
      <h1>Users</h1>
      <div className="toolbar">
        <label>
          Search users
          <input ref={search} value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <ExportMenu onExport={(format) => announce(`The ${format} export is ready.`)} />
        {admin && selected.length > 0 && (
          <button
            type="button"
            className="danger"
            onClick={() =>
              setOpen({ type: 'deactivate', users: users.filter((user) => selected.includes(user.id)), bulk: true })
            }
          >
            Deactivate selected
          </button>
        )}
        {admin && (
          <button ref={newButton} type="button" className="primary" onClick={() => setOpen({ type: 'create' })}>
            New user
          </button>
        )}
      </div>
      <div className="notice">
        <p role="status">{message}</p>
        {createdId && (
          <button type="button" onClick={undo}>
            Undo
          </button>
        )}
      </div>
      <table>
        <thead>
          <tr>
            <th>Select</th>
            <th>Name</th>
            <th>Email</th>
            <th>Role</th>
            <th>Status</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {matches.map((user) => (
            <tr key={user.id}>
              <td>
                <input
                  type="checkbox"
                  aria-label={`Select ${user.name}`}
                  checked={selected.includes(user.id)}
                  onChange={(event) =>
                    setSelected(event.target.checked ? [...selected, user.id] : selected.filter((id) => id !== user.id))
                  }
                />
              </td>
              <td id={`user-${user.id}`}>{user.name}</td>
              <td>{user.email}</td>
              <td>{user.branch ? `${user.role}, ${user.branch}` : user.role}</td>
              <td>{user.active ? 'Active' : 'Inactive'}</td>
              <td className="actions">
                <button type="button" aria-describedby={`user-${user.id}`} onClick={() => setOpen({ type: 'edit', user })}>
                  Edit
                </button>
                {admin && user.active && (
                  <button
                    type="button"
                    className="danger"
                    aria-describedby={`user-${user.id}`}
                    onClick={() => setOpen({ type: 'deactivate', users: [user], bulk: false })}
                  >
                    Deactivate
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {users.length > 0 && matches.length === 0 && (
        <div className="panel">
          <p>No users match your search.</p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              search.current!.focus();
            }}
          >
            Clear search
          </button>
        </div>
      )}
      {open?.type === 'create' && <UserFormDialog title="New user" onSave={create} onClose={() => setOpen(null)} />}
      {open?.type === 'edit' && (
        <UserFormDialog
          title="Edit user"
          initial={open.user}
          onSave={(fields) => edit(open.user.id, fields)}
          onClose={() => setOpen(null)}
        />
      )}
      {open?.type === 'deactivate' && (
        <Dialog title="Deactivate?" onClose={() => setOpen(null)}>
          <p>{open.users.map((user) => user.name).join(', ')} will no longer be able to sign in.</p>
          <div className="buttons">
            <button type="button" onClick={() => setOpen(null)}>
              Keep active
            </button>
            <button type="button" className="danger" onClick={() => deactivate(open.users, open.bulk)}>
              Yes, deactivate
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
