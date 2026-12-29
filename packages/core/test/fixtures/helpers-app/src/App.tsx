import { Switch, Route, Link } from 'wouter';
import { Listbox } from './Listbox';
import { Autocomplete } from './Autocomplete';

export function App({ form }: { form: Record<string, string> }) {
  const field = (key: string, label: string) => (
    <label>
      {label}
      <input name={key} />
    </label>
  );
  const choice = (value: string, label: string) => (
    <label>
      <input type="radio" name="kind" value={value} /> {label}
    </label>
  );
  const labelled = (key: string, label: string) => (
    <div>
      <label htmlFor={key}>{label}</label>
      <input id={key} value={form[key]} />
    </div>
  );
  return (
    <Switch>
      <Route path="/">
        <Link href="/new">New</Link>
        <form>
          {field('email', 'Email')}
          {field('phone', 'Phone')}
          {choice('a', 'Morning')}
          {choice('b', 'Evening')}
          {field(form.extra, form.extraLabel)}
          {labelled('city', 'City')}
          <Listbox label="Speciality" />
          <Autocomplete label="Patient" />
        </form>
      </Route>
    </Switch>
  );
}
