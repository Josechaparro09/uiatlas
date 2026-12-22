import { MENU } from '../shared/menu.js';

const shown = MENU.filter((entry) => entry.title);

export const Menu = () => (
  <ul>
    {shown.map(({ title }) => (
      <li role="menuitem">{title}</li>
    ))}
  </ul>
);
