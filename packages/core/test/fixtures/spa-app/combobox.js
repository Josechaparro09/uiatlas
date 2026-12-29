// A select built from a button and a popup, as component libraries do.
export function combobox(button, options, chosen) {
  const id = `${button.id}-list`;
  button.setAttribute('aria-controls', id);
  button.addEventListener('click', () => {
    const list = document.createElement('div');
    list.id = id;
    list.setAttribute('role', 'listbox');
    const others = [...document.body.children];
    for (const other of others) other.setAttribute('aria-hidden', 'true');
    for (const label of options) {
      const option = document.createElement('div');
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(button.textContent === label));
      option.textContent = label;
      option.style.cursor = 'pointer';
      option.addEventListener('click', () => {
        button.textContent = label;
        for (const other of others) other.removeAttribute('aria-hidden');
        list.remove();
        chosen?.(label);
      });
      list.append(option);
    }
    document.body.append(list);
  });
}
