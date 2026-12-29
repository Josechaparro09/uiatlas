export function Radios({ options, onChange }: { options: string[]; onChange?: (value: string) => void }) {
  return (
    <div>
      {options.map((option) => (
        <label key={option}>
          <input type="radio" name="way" onChange={() => onChange?.(option)} />
          {option}
        </label>
      ))}
    </div>
  );
}

export function Tabs(props: { tabs: { label: string; value: string }[] }) {
  return (
    <nav>
      {props.tabs.map((tab) => (
        <button key={tab.value} role="tab">{tab.label}</button>
      ))}
    </nav>
  );
}

export function Menu({ items }: { items: [string, () => void][] }) {
  return (
    <ul>
      {items.map(([title, run]) => (
        <li key={title} role="menuitem" onClick={run}>{title}</li>
      ))}
    </ul>
  );
}
