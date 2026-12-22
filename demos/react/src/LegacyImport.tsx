export function LegacyImport({ onImport }: { onImport: () => void }) {
  return (
    <button type="button" onClick={onImport}>
      Legacy import
    </button>
  );
}
