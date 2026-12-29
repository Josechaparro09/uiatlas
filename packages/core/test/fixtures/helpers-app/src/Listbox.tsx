export function Listbox({ label }: { label: string }) {
  return (
    <div>
      <span id="speciality-label">{label}</span>
      <button type="button" aria-haspopup="listbox" aria-labelledby="speciality-label" />
      <ul role="listbox" />
    </div>
  );
}
