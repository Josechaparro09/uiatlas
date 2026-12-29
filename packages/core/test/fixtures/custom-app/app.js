// Controls built the way component libraries build them, without the libraries.
const place = document.getElementById('place');
const make = (html) => {
  place.innerHTML = html;
};

document.getElementById('open').addEventListener('click', () => {
  // A form whose fields are sent by a button of type "button".
  make(`<form>
    <label><span class="hidden"><input type="radio" name="way" value="pickup" /></span><span>Pickup</span></label>
    <label><span class="hidden"><input type="radio" name="way" value="delivery" /></span><span>Delivery</span></label>
    <div id="more"></div>
    <label id="customer-label">Customer</label>
    <input id="customer" role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="customers" aria-labelledby="customer-label" readonly />
    <div id="popup"></div>
    <div role="group" aria-label="Date" id="date">
      <span role="spinbutton" tabindex="0" contenteditable="true" aria-label="month" aria-valuemax="12">mm</span>/<span role="spinbutton" tabindex="0" contenteditable="true" aria-label="day" aria-valuemax="31">dd</span>/<span role="spinbutton" tabindex="0" contenteditable="true" aria-label="year" aria-valuemax="9999">yyyy</span>
    </div>
    <button type="button" id="next" disabled>Continue</button>
  </form>`);
  const form = place.querySelector('form');
  const customer = form.querySelector('#customer');
  const popup = form.querySelector('#popup');
  const segments = [...form.querySelectorAll('[role=spinbutton]')];
  const ready = () => {
    const way = form.querySelector('[name=way]:checked');
    const address = form.querySelector('#address');
    form.querySelector('#next').disabled = !(way && (!address || address.value) && customer.value && segments.every((s) => s.hasAttribute('aria-valuenow')));
  };
  for (const radio of form.querySelectorAll('[name=way]')) {
    radio.addEventListener('change', () => {
      form.querySelector('#more').innerHTML = radio.value === 'delivery' ? '<label>Street address <input id="address" /></label>' : '';
      ready();
    });
  }
  form.addEventListener('input', ready);
  // The list is described to screen readers only, and drawn beside it.
  customer.addEventListener('click', () => {
    customer.setAttribute('aria-expanded', 'true');
    popup.innerHTML = `<div><div role="listbox" id="customers" class="list"><div role="option">1</div></div>
      <div><div title="Ada Fern">Ada Fern</div><div title="Bo Oak">Bo Oak</div></div></div>`;
    popup.querySelector('[role=option]').textContent = 'Ada Fern';
    for (const item of popup.querySelectorAll('[title]')) {
      item.style.cursor = 'pointer';
      item.addEventListener('click', () => {
        customer.value = item.title;
        customer.setAttribute('aria-expanded', 'false');
        popup.innerHTML = '';
        ready();
      });
    }
  });
  for (const segment of segments) {
    let typed = '';
    segment.addEventListener('focus', () => (typed = ''));
    segment.addEventListener('keydown', (event) => {
      if (!/^\d$/.test(event.key)) return;
      event.preventDefault();
      typed += event.key;
      segment.textContent = typed;
      segment.setAttribute('aria-valuenow', typed);
      ready();
    });
  }
  form.querySelector('#next').addEventListener('click', () => make('<button type="button">Create order</button>'));
});
