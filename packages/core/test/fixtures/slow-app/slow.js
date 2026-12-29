export async function render(main) {
  main.textContent = 'Loading';
  await fetch('/data');
  main.innerHTML = '<button type="button">Ready</button>';
}
