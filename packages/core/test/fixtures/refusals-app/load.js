const form = document.forms[0];
const validate = (v) => ({
  unit: v.load === 'Sealed box' ? (/^SB-\d{3}$/.test(v.unit) ? null : 'Not valid') : /^ZZ\d{2}$/.test(v.unit) ? null : 'Not valid',
});
form.onsubmit = (event) => {
  event.preventDefault();
  const load = form.querySelector('input[type=radio]:checked')?.parentElement.textContent.trim();
  // Loose parts are not taken on this day, whatever is written.
  const wrong = load === 'Loose parts' ? 'Not valid' : validate({ load, unit: document.querySelector('#unit').value }).unit;
  document.querySelector('#said').textContent = wrong ?? '';
  if (load && !wrong) document.body.insertAdjacentHTML('beforeend', '<button>Print slot</button>');
};
