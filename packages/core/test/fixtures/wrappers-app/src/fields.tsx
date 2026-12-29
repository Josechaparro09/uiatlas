import * as React from 'react';
import { useForm } from 'react-hook-form';
import { Field, Label, Switch, FormControlLabel, Radio, Select, SelectTrigger, SelectValue } from './ui';

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Field label={label}>
      {children}
    </Field>
  );
}

export function Form({ amountLabel }: { amountLabel: string }) {
  const { register } = useForm();
  return (
    <form>
      <Row label="Quantity">
        <input type="number" />
      </Row>
      <Field>
        <Label>Gift wrap</Label>
        <Switch>⏻</Switch>
      </Field>
      <FormControlLabel control={<Radio />} label="Pickup" />
      <Field>
        <Label>Category</Label>
        <Select>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
        </Select>
      </Field>
      <input {...register('reference')} />
    </form>
  );
}
