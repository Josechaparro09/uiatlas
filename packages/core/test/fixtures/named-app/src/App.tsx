import { Button, Menu, MenuItem, Tab, Tabs, Checkbox, InputGroup, DateInput } from 'some-ui-kit';
import { useState } from 'react';
import { labels } from './labels';

const monthLabels = {
  labelPrevious: () => 'Previous month',
  labelNext: () => 'Next month',
};

export function App() {
  const [step, setStep] = useState(0);
  const [query, setQuery] = useState('');
  return (
    <>
      <Menu>
        <MenuItem text="Sign out" onClick={() => setStep(0)} />
      </Menu>
      <Tabs>
        <Tab id="first" title="Overview" />
      </Tabs>
      {step === 1 && (
        <>
          <InputGroup placeholder="Search exam" value={query} onValueChange={setQuery} />
          <Checkbox label="Signed" />
          <Button text="Back" onClick={() => setStep(0)} />
        </>
      )}
      {step === 2 && <DateInput placeholder="Day" dayPickerProps={{ labels: monthLabels, extra: labels }} />}
    </>
  );
}
