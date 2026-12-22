import { h } from './jsx';
import { Button, Field } from './ui';

const FLAGS = { export: false };
const items = ['Apple', 'Pear'];
let open = false;
let saved = false;
let query = '';

export function App({ render }: any) {
  const admin = new URLSearchParams(location.search).get('role') === 'admin';
  const show = (value: boolean) => {
    open = value;
    render();
  };
  if (location.pathname === '/about') {
    return (
      <main>
        <h1>About</h1>
        <a href="/items">Back to items</a>
      </main>
    );
  }
  const shown = items.filter((item) => item.toLowerCase().includes(query));
  return (
    <main>
      <h1>Items</h1>
      <nav>
        <a href="/about">About</a>
      </nav>
      <input
        type="search"
        aria-label="Search items"
        value={query}
        onInput={(event: any) => {
          query = event.target.value.toLowerCase();
          render();
        }}
      />
      {shown.length === 0 && <button type="button">Clear search</button>}
      <Button onClick={() => show(true)}>New item</Button>
      {admin && <button type="button">Delete all</button>}
      {FLAGS.export && <button type="button">Export</button>}
      <button type="button" disabled>Archive</button>
      <table>
        <tbody>
          {shown.map((item) => (
            <tr>
              <td>{item}</td>
              <td>
                <button type="button" aria-label={`Edit ${item}`}>Edit</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {saved && <p role="status">Item saved</p>}
      {open && (
        <div role="dialog" aria-label="New item">
          <Field label="Name" id="name" />
          <select aria-label="Color">
            <option>Red</option>
            <option>Blue</option>
          </select>
          <Button
            onClick={() => {
              saved = true;
              show(false);
            }}
          >
            Save
          </Button>
          <Button onClick={() => show(false)}>Cancel</Button>
        </div>
      )}
    </main>
  );
}
