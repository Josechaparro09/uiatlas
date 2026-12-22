import { button, el } from './dom.js';

export function exportMenu(onExport) {
  const trigger = button('Export', () => (menu.isConnected ? close() : open()), {
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
  });
  const items = ['CSV', 'PDF'].map((format) =>
    button(
      format,
      () => {
        close();
        trigger.focus();
        onExport(format);
      },
      { role: 'menuitem' },
    ),
  );
  const menu = el('div', { role: 'menu', 'aria-label': 'Export' }, ...items);

  function open() {
    root.append(menu);
    trigger.setAttribute('aria-expanded', 'true');
    items[0].focus();
  }

  function close() {
    menu.remove();
    trigger.setAttribute('aria-expanded', 'false');
  }

  const root = el(
    'div',
    {
      className: 'menu',
      onkeydown: (event) => {
        if (!menu.isConnected) return;
        if (event.key === 'Escape') {
          close();
          trigger.focus();
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        const next = items.indexOf(document.activeElement) + (event.key === 'ArrowDown' ? 1 : -1);
        items[(next + items.length) % items.length].focus();
      },
      onfocusout: (event) => {
        if (event.relatedTarget && !root.contains(event.relatedTarget)) close();
      },
    },
    trigger,
  );
  return root;
}
