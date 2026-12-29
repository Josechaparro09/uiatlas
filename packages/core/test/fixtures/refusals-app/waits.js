(function claim(data) {
  const ready = () => /^HG\/\d{6}$/.test(data.policy) && Number(data.policy.slice(3)) % 7 === 3 && data.phone.length > 8;
  for (const id of Object.keys(data))
    document.getElementById(id).oninput = (event) => {
      data[id] = event.target.value;
      document.getElementById('send').disabled = !ready();
    };
  document.forms[0].onsubmit = (event) => {
    event.preventDefault();
    document.body.insertAdjacentHTML('beforeend', '<button>Print claim</button>');
  };
})({ policy: '', phone: '' });
