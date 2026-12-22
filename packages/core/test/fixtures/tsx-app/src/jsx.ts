export function h(tag: unknown, props: Record<string, unknown> | null, ...children: unknown[]): unknown {
  if (typeof tag === 'function') return tag({ ...props, children });
  const element = document.createElement(tag as string);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (key.startsWith('on')) element.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    else if (key === 'htmlFor') element.setAttribute('for', value as string);
    else if (value !== false && value !== undefined) element.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(5)) {
    if (child !== false && child !== null && child !== undefined) element.append(child as Node);
  }
  return element;
}
