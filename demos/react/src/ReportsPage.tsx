import { useEffect, useRef, useState } from 'react';
import { request } from './api.ts';

interface Report {
  date: string;
  active: number;
  inactive: number;
}

const account = { plan: 'free' as 'free' | 'pro' };

export function ReportsPage() {
  const [date, setDate] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [help, setHelp] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const helpIcon = useRef<HTMLSpanElement>(null);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function run() {
    clearTimeout(timer.current);
    setReport(null);
    const result = await request<Report>('GET', `/api/reports?date=${encodeURIComponent(date)}`);
    timer.current = setTimeout(() => setReport(result), 300);
  }

  function closeHelp() {
    setHelp(false);
    helpIcon.current!.focus();
  }

  return (
    <>
      <h1>
        Reports{' '}
        <span
          ref={helpIcon}
          className="icon"
          tabIndex={0}
          onClick={() => setHelp(true)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            setHelp(true);
          }}
        >
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
            <circle cx="10" cy="10" r="8" />
            <path d="M7.8 7.8a2.2 2.2 0 1 1 3.1 2c-.6.3-.9.7-.9 1.4M10 14v.4" />
          </svg>
        </span>
      </h1>
      {help && (
        <section className="panel" aria-label="Help" onKeyDown={(event) => event.key === 'Escape' && closeHelp()}>
          <p>Pick a date and run the report to count active and inactive users.</p>
          <button type="button" autoFocus onClick={closeHelp}>
            Close help
          </button>
        </section>
      )}
      <div className="toolbar">
        <label>
          Date
          <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
        <button type="button" className="primary" onClick={run}>
          Run
        </button>
        {account.plan === 'pro' && <button type="button">Schedule</button>}
      </div>
      {report && (
        <div className="panel">
          <p>
            {report.active} active and {report.inactive} inactive users.
          </p>
          <a
            href={`data:text/csv,active,inactive%0A${report.active},${report.inactive}`}
            download="users-report.csv"
          >
            Download
          </a>
        </div>
      )}
    </>
  );
}
