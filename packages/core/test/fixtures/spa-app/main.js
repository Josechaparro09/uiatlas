const role = new URLSearchParams(location.search).get('role');
const account = document.getElementById('account');
account.textContent = `${role === 'viewer' ? 'Bo Viewer' : 'Ada Admin'} ▾`;
account.addEventListener('click', () => {
  const menu = document.createElement('div');
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', account.textContent);
  menu.innerHTML = '<button type="button" role="menuitem">Log out</button>';
  document.body.append(menu);
});

const main = document.querySelector('main');
// Like a lazy route: the old page stays on screen until the module of the new one has arrived.
async function show(path) {
  const page = path === '/orders' ? await import('./orders.js') : await import('./home.js');
  main.replaceChildren(...page.render());
}

for (const link of document.querySelectorAll('nav a')) {
  link.addEventListener('click', (event) => {
    event.preventDefault();
    // The address changes at once; the new page is drawn frames later, with no timer or request to see.
    history.pushState(null, '', link.getAttribute('href'));
    let frames = 8;
    const next = () => (frames-- ? requestAnimationFrame(next) : show(location.pathname));
    next();
  });
}
show(location.pathname);
