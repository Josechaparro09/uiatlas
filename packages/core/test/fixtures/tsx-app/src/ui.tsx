import { h } from './jsx';

export function Button({ children, ...rest }: any) {
  return <button type="button" {...rest}>{children}</button>;
}

export function Field({ label, id }: any) {
  return (
    <p>
      <label htmlFor={id}>{label}</label>
      <input id={id} />
    </p>
  );
}
