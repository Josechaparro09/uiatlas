export function Autocomplete({ label, options = [] }: { label: string; options?: string[] }) {
  return (
    <div>
      <label htmlFor="who">{label}</label>
      <input id="who" role="combobox" aria-controls="who-list" />
      <ul id="who-list" role="listbox">
        {options.map((option) => (
          <li role="option" key={option}>
            {option}
          </li>
        ))}
      </ul>
    </div>
  );
}
