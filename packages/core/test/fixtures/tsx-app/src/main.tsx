import { App } from './App';
import { h } from './jsx';

const root = document.getElementById('root')!;
function render() {
  root.replaceChildren((<App render={render} />) as unknown as Node);
}
render();
