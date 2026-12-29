const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

(function shift(fields) {
  document.forms[0].onsubmit = (event) => {
    event.preventDefault();
    const { start, end, pause } = fields;
    const found = [];
    const span = start && end ? minutes(end) - minutes(start) : 0;
    if (span <= 0) found.push('It must end after it starts.');
    if (span > 600) found.push('It cannot be longer than ten hours.');
    if (span > 360 && Number(pause) < 30) found.push('A long one needs a break.');
    if (Number(pause) * 8 !== span) found.push('The break is an eighth of it.');
    said.innerHTML = found.map((line) => `<li>${line}</li>`).join('');
    if (!found.length) document.body.insertAdjacentHTML('beforeend', '<button>Print shift</button>');
  };
  for (const id of Object.keys(fields)) document.getElementById(id).oninput = (event) => (fields[id] = event.target.value);
})({ start: '', end: '', pause: '' });
