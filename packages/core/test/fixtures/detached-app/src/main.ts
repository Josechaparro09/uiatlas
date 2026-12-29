// The usual way to hand out a file: the link is never part of the page.
export function download(url: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = 'orders.csv';
  link.click();
}

export function pick() {
  const input = document.createElement('input');
  input.type = 'file';
  input.addEventListener('change', () => {});
  input.click();
}

export function help() {
  const anchor = document.createElement('a');
  anchor.href = '/help';
  anchor.textContent = 'Help';
  document.body.append(anchor);
}

export function made() {
  const button = document.createElement('button');
  button.textContent = 'Returned';
  return button;
}

export function passed(place: (element: Element) => void) {
  const button = document.createElement('button');
  button.textContent = 'Passed on';
  place(button);
}
