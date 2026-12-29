import { html } from './dom.js';

export const render = () => {
  const nodes = html('<h1>Home</h1><button type="button">Help</button><button type="button">Rename</button>');
  // Changes the address and nothing else.
  nodes[2].addEventListener('click', () => history.pushState(null, '', '/renamed'));
  return nodes;
};
