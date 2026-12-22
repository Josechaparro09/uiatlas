import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

export function ExportMenu({ onExport }: { onExport: (format: string) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = () => [...root.current!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];

  useEffect(() => {
    if (open) items()[0]?.focus();
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current!.focus();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === 'Escape') close();
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const list = items();
    const step = event.key === 'ArrowDown' ? 1 : -1;
    const next = list.indexOf(document.activeElement as HTMLButtonElement) + step;
    list[(next + list.length) % list.length]!.focus();
  }

  return (
    <div
      className="menu"
      ref={root}
      onKeyDown={onKeyDown}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button ref={trigger} type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        Export
      </button>
      {open && (
        <div role="menu" aria-label="Export">
          {['CSV', 'PDF'].map((format) => (
            <button
              key={format}
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                onExport(format);
              }}
            >
              {format}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
