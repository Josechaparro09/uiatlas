import { el } from './dom.js';

let count = 0;

export function openDialog(title, ...content) {
  const titleId = `dialog-title-${++count}`;
  const dialog = el('dialog', { 'aria-modal': 'true', 'aria-labelledby': titleId }, el('h2', { id: titleId }, title), ...content);
  const close = () => {
    dialog.close();
    dialog.remove();
  };
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  document.querySelector('main').append(dialog);
  dialog.showModal();
  return close;
}
