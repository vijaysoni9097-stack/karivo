import { CalendarDays } from 'lucide-react';
import { datePreset, dateRangeError, type DatePreset, type DateRange } from '../lib/reports';

export function DateRangeFilter({
  value,
  onChange,
  id,
}: {
  value: DateRange;
  onChange: (value: DateRange) => void;
  id: string;
}) {
  const error = dateRangeError(value);
  return (
    <div className="report-date-filter">
      <div className="report-date-fields">
        <CalendarDays size={17} aria-hidden="true" />
        <label htmlFor={`${id}-from`}>
          From
          <input
            id={`${id}-from`}
            type="date"
            value={value.from}
            max={value.to || undefined}
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(e) => onChange({ ...value, from: e.target.value })}
          />
        </label>
        <label htmlFor={`${id}-to`}>
          To
          <input
            id={`${id}-to`}
            type="date"
            value={value.to}
            min={value.from || undefined}
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={(e) => onChange({ ...value, to: e.target.value })}
          />
        </label>
      </div>
      <div className="report-date-presets" aria-label="Date shortcuts">
        {(
          [
            ['today', 'Today'],
            ['yesterday', 'Yesterday'],
            ['week', 'Last 7 days'],
            ['month', 'This month'],
            ['all', 'All dates'],
          ] as [DatePreset, string][]
        ).map(([preset, label]) => {
          const range = datePreset(preset);
          const active = value.from === range.from && value.to === range.to;
          return (
            <button
              key={preset}
              className={active ? 'active' : ''}
              aria-pressed={active}
              onClick={() => onChange(range)}
            >
              {label}
            </button>
          );
        })}
      </div>
      {error && (
        <p className="report-date-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
