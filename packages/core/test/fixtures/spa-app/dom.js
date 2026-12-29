export function html(markup) {
  const template = document.createElement('template');
  template.innerHTML = markup;
  return [...template.content.children];
}
