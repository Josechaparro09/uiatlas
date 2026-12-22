import { useState } from 'react';
import type { Role } from './router.ts';

export function SettingsPage({ role }: { role: Role }) {
  const [advanced, setAdvanced] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState('');

  if (role !== 'admin') {
    return (
      <>
        <h1>Settings</h1>
        <p>You do not have access</p>
      </>
    );
  }

  return (
    <>
      <h1>Settings</h1>
      <button type="button" aria-expanded={advanced} onClick={() => setAdvanced(!advanced)}>
        Advanced
      </button>
      {advanced && (
        <section className="panel" aria-label="Advanced">
          <p>Restore every setting to its default value.</p>
          <div className="toolbar">
            <button
              type="button"
              className="danger"
              onClick={() => {
                setConfirming(true);
                setMessage('');
              }}
            >
              Reset
            </button>
            {confirming && (
              <button
                type="button"
                className="danger"
                autoFocus
                onClick={() => {
                  setConfirming(false);
                  setMessage('Settings were restored to their defaults.');
                }}
              >
                Confirm reset
              </button>
            )}
          </div>
        </section>
      )}
      <p role="status">{message}</p>
    </>
  );
}
