import { SECTIONS } from './data.js';

export function Nav({ admin }: { admin: boolean }) {
  return (
    <nav>
      {SECTIONS.filter((section) => admin || section.path === '/a').map((section) => (
        <a href={section.path}>{section.title}</a>
      ))}
      {['CSV', 'PDF'].map((format) => (
        <button type="button">{format}</button>
      ))}
    </nav>
  );
}
