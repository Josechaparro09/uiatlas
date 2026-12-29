import { OverflowMenuItem, Button, Checkbox, IconButton, TextInput, Toggle, Select, FormGroup, DatePickerInput } from 'carbon-like';
import { TextField, Switch, Actions } from 'polaris-like';
import { FormField, Input, InputNumber } from 'other-kit';

export function App({ rows }) {
  return (
    <main>
      <TextInput id="a" labelText="Full name" helperText="As on the passport" placeholder="Ada" />
      <Checkbox id="b" labelText="Accept the terms" />
      <Toggle id="c" labelText="Email alerts" labelA="No" labelB="Yes" />
      <Select id="d" titleText="Country" label="Choose an option" invalidText="Required" />
      <DatePickerInput id="e" labelText="Start date" placeholder="dd/mm" />
      <IconButton iconDescription="Download report" />
      <Actions.Button accessibilityLabel="Delete row" />
      <Button buttonLabel="Upload file" labelTestId="upload-label" />
      <TextField fieldLabel="Reference" errorText="Required" errorLabel="Wrong" />
      <FormGroup legendText="Gift wrapping">
        <Checkbox id="f" />
      </FormGroup>
      <FormField label="Quantity">
        <InputNumber />
      </FormField>
      <label htmlFor="code">Promo code</label>
      <Input id="code" />
      <Switch />
      <Checkbox name="newsletter" />
      <OverflowMenuItem itemText="Check in" onClick={rows.open} />
      <TextInput id="g" labelText={rows.title} />
    </main>
  );
}
