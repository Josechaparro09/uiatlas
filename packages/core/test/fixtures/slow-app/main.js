// Like a lazy route on a busy machine: the module takes long to arrive, and only then asks for data.
import('./slow.js').then((page) => page.render(document.querySelector('main')));
