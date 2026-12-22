// Invented data to fill forms with.
import type { Seen } from './in-page.ts';

const BY_TYPE: Record<string, string> = {
  email: 'alex.doe@example.com',
  number: '7',
  date: '2026-01-15',
  'datetime-local': '2026-01-15T10:30',
  time: '10:30',
  month: '2026-01',
  week: '2026-W03',
  tel: '5550100123',
  url: 'https://example.com',
  password: 'Example-passw0rd',
};

const BY_NAME: [RegExp, string][] = [
  [/e-?mail|correo/i, 'alex.doe@example.com'],
  [/phone|tel[eé]fono/i, '5550100123'],
  [/date|fecha/i, '2026-01-15'],
  [/amount|quantity|price|age|number|cantidad|precio/i, '7'],
  [/name|nombre/i, 'Alex Doe'],
];

export const isSearch = (control: Seen) => control.inputType === 'search' || /search|filter|find|buscar|filtrar/i.test(control.name ?? '');
export const NO_MATCH = 'zzz-no-match';

export function valueFor(control: Seen): string {
  if (isSearch(control)) return 'a';
  const byType = BY_TYPE[control.inputType ?? ''];
  return byType ?? BY_NAME.find(([pattern]) => pattern.test(control.name ?? ''))?.[1] ?? 'Example text';
}
