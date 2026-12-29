import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

// A code that only the server knows: no value tried here gets through.
function Invite() {
  const [step, setStep] = useState(0);
  const [error, setError] = useState('');
  const send = async (event) => {
    event.preventDefault();
    const { ok } = await (await fetch('/api/check')).json();
    if (ok) setStep(1);
    else setError('That code is not valid');
  };
  if (step === 1) return <button type="button">Choose plan</button>;
  return (
    <form onSubmit={send}>
      <label>Invite code <input name="code" /></label>
      {error ? <p role="alert">{error}</p> : null}
      <button type="submit">Redeem code</button>
    </form>
  );
}

// The first value tried ends in a waiting list; another one goes on.
function Team() {
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  if (step === 1) return <p>You are on the waiting list</p>;
  if (step === 2) return <button type="button">Invite teammates</button>;
  return (
    <form onSubmit={(event) => (event.preventDefault(), setStep(name === '' ? 0 : name === 'Alex Doe' ? 1 : 2))}>
      <label>Team name <input value={name} onChange={(event) => setName(event.target.value)} /></label>
      <button type="submit">Create team</button>
    </form>
  );
}

function Checkout() {
  const [view] = useState('cart');
  if (view === 'paid') return <button type="button">Download invoice</button>;
  return <p>Your cart is empty</p>;
}

const tips = [{ text: 'Save often' }];
function Tips() {
  const [index] = useState(0);
  return <p>{tips[index].text.toUpperCase()}</p>;
}

function Receipt() {
  const [done] = useState(false);
  useEffect(() => {
    if (done) fetch('/api/save', { method: 'POST' }).catch(() => {});
  }, [done]);
  return done ? <button type="button">Share receipt</button> : null;
}

createRoot(document.getElementById('root')).render(
  <main>
    <h1>Signup</h1>
    <section><Invite /></section>
    <section><Team /></section>
    <Checkout />
    <Tips />
    <Receipt />
  </main>,
);
