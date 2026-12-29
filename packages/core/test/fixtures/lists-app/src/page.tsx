import { Menu, Radios, Tabs } from './ui';
import { PERIODS } from './options';

const ROWS = [
  { label: 'Details', value: 'details' },
  { label: 'History', value: 'history' },
];

export function Page({ extra }: { extra: string[] }) {
  return (
    <main>
      <Radios options={['Card', 'Transfer', 'At the desk']} />
      <Tabs tabs={ROWS} />
      <Menu items={[['Duplicate', () => {}], ['Archive', () => {}]]} />
      {PERIODS.map((period) => (
        <button key={period}>{period}</button>
      ))}
      <Radios options={extra} />
    </main>
  );
}
