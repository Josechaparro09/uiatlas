import { OverflowActions, Wizard, FormField, Select } from 'some-kit';

const option = (name) => ({ id: name, text: name });

export function Lease({ flags }) {
  return (
    <main>
      <OverflowActions items={[{ id: 'sms', text: 'Text the tenant' }, ...(flags.letters ? [{ id: 'letter', text: 'Send a letter' }] : [])]} />
      <OverflowActions items={['Archive lease', 'Copy lease'].map((name) => option(name))} />
      <Select items={[{ id: 'a', text: 'Not an entry' }]} />
      <FormField label="Move-in date">
        <input placeholder="YYYY/MM/DD" />
      </FormField>
      <FormField label="Building">
        <select aria-label="">
          <option value="">Choose a building</option>
        </select>
      </FormField>
      <Wizard
        steps={[
          { title: 'The unit', content: <input aria-label="Unit number" /> },
          { title: 'The terms', content: <input aria-label="Deposit" /> },
        ]}
      />
    </main>
  );
}
