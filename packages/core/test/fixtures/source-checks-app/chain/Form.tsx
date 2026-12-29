import { useState, type ChangeEvent } from 'react';
import { lastIsSum } from './code';
import { ranked } from './table';

const ZONES: Record<string, string> = { North: '41', South: '72' };
const AGES: Record<string, number> = { Infants: 2, Juniors: 9 };

const serialError = (s: string) => (lastIsSum(s) ? '' : 'No');
const long = (text: string) => (text.length >= 4 ? null : 'Too short');

export default function Form({ Item, Input }: any) {
  const [v, setV] = useState({ total: '', one: '', two: '', zip: '', zone: '', group: '', age: '', note: '' });
  const [unit, setUnit] = useState('');
  const box = (k: 'total' | 'one', caption: string) => <Item label={caption}><Input value={v[k]} onChange={(e: any) => setV({ ...v, [k]: e.target.value })} /></Item>;
  const validate = { note: long(v.note) };
  function send() {
    const x: Record<string, string> = {};
    if (!v.zip.startsWith(ZONES[v.zone] ?? '-')) x.zip = 'Wrong area';
    if (v.group && Math.abs(AGES[v.group] - +v.age) > 1) x.group = 'Wrong age';
  }
  return (
    <form onSubmit={send}>
      {box('total', 'Grand total')}
      {box('one', 'First part')}
      <Item name="badge" rules={[{ validator: async (_: unknown, value: string) => { if (value && !lastIsSum(value)) throw new Error('No'); } }]}><Input /></Item>
      <Item name="rank" rules={[{ validator: async (_: unknown, value: string) => { if (value && !ranked(value)) throw new Error('No'); } }]}><Input /></Item>
      <label htmlFor="serial">Serial number</label>
      <input id="serial" onChange={(e: ChangeEvent<HTMLInputElement>) => e.target.setCustomValidity(serialError(e.target.value))} />
      <Item label={unit ? 'Container number' : 'Plate'}><Input value={v.note} /></Item>
    </form>
  );
}
