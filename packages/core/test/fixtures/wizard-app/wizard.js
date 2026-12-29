import { html } from './dom.js';

const PATIENTS = ['Ada Fern', 'Bo Oak', 'Cy Elm', 'Di Ash', 'Eve Yew', 'Flo Fir', 'Gil Box', 'Hal Ivy', 'Ida Bay', 'Jo Plum'];

export function wizard() {
  const [header, form] = html(`<header><h1>New visit</h1></header><form></form>`);
  const submit = (label) => `<button type="submit" disabled>${label}</button>`;
  // The button is enabled once everything the step asks for is there.
  const gate = (ready) => {
    const check = () => (form.querySelector('[type=submit]').disabled = !ready());
    form.oninput = form.onchange = check;
    check();
    return check;
  };
  const value = (selector) => form.querySelector(selector)?.value;

  function first() {
    form.innerHTML = `
      <label><input type="checkbox" id="fresh"> New patient</label>
      <div id="who"></div>
      <label>Type <select id="type"><option value="">Choose…</option><option>General</option><option>Special</option></select></label>
      ${submit('Continue')}`;
    let picked = '';
    const who = form.querySelector('#who');
    const known = () => {
      who.innerHTML = `<label for="patient">Patient</label>
        <input id="patient" role="combobox" aria-controls="patients" aria-expanded="false" autocomplete="off">`;
      const input = who.querySelector('input');
      const open = () => {
        who.querySelector('ul')?.remove();
        const list = document.createElement('ul');
        list.id = 'patients';
        list.setAttribute('role', 'listbox');
        for (const name of PATIENTS.filter((name) => name.includes(input.value) || input.value === picked)) {
          const option = document.createElement('li');
          option.setAttribute('role', 'option');
          option.textContent = name;
          // Before the input loses the focus.
          option.addEventListener('mousedown', (event) => {
            event.preventDefault();
            picked = input.value = name;
            list.remove();
            check();
          });
          list.append(option);
        }
        who.append(list);
      };
      input.addEventListener('focus', open);
      input.addEventListener('input', () => ((picked = ''), open()));
      input.addEventListener('blur', () => who.querySelector('ul')?.remove());
    };
    known();
    const fresh = form.querySelector('#fresh');
    fresh.addEventListener('change', () => {
      if (fresh.checked) who.innerHTML = '<label>Full name <input id="name"></label>';
      else known();
      check();
    });
    const check = gate(() => (fresh.checked ? value('#name') : picked) && value('#type'));
    form.onsubmit = (event) => (event.preventDefault(), second());
  }

  function second() {
    form.innerHTML = `
      <label>Date <input type="date" id="date" min="2099-01-01"></label>
      <div id="times"></div>
      <fieldset><legend>Mode</legend>
        <label><input type="radio" name="mode" checked> In person</label>
        <label><input type="radio" name="mode" id="video"> Video</label></fieldset>
      <div id="link"></div>
      <button type="button">Back</button>${submit('Continue')}`;
    const times = form.querySelector('#times');
    form.querySelector('#date').addEventListener('input', () => {
      times.innerHTML = value('#date') >= '2099-01-01'
        ? ['08:00', '09:00', '10:00'].map((time) => `<label><input type="radio" name="time"> ${time}</label>`).join('')
        : '';
    });
    form.querySelector('#video').addEventListener('change', () => {
      form.querySelector('#link').innerHTML = '<label>Video address <input type="url" id="address"></label>';
    });
    gate(() => times.querySelector(':checked'));
    form.querySelector('[type=button]').onclick = first;
    form.onsubmit = (event) => (event.preventDefault(), third());
  }

  function third() {
    form.innerHTML = `
      <label>Reason <textarea id="reason"></textarea></label>
      <label><input type="checkbox" id="consent"> I accept</label>
      ${submit('Create visit')}<p></p>`;
    gate(() => value('#reason') && form.querySelector('#consent').checked);
    form.onsubmit = async (event) => {
      event.preventDefault();
      await fetch('/api/visits', { method: 'POST' });
      form.querySelector('p').innerHTML = '<button type="button">Open the visit</button>';
    };
  }

  first();
  return [header, form];
}
