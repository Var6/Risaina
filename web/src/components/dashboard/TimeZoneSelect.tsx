'use client';

import { canonicalTimeZone, timeZoneLabel } from '@/lib/time';

export interface ZoneOption {
  value: string;
  label: string;
}

/**
 * A plain select of time zones with friendly names. The options are built on the server (see zoneOptions)
 * to keep hydration stable.
 */
export function TimeZoneSelect({
  id,
  value,
  onChange,
  zones,
  hint,
}: {
  id: string;
  value: string;
  onChange: (tz: string) => void;
  zones: ZoneOption[];
  hint?: string;
}) {
  // A zone saved under an old name (Asia/Calcutta) shows as today's name; saving sends the new one.
  const shown = canonicalTimeZone(value);
  const options = zones.some((z) => z.value === shown) ? zones : [{ value: shown, label: timeZoneLabel(shown) }, ...zones];
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        Time zone
      </label>
      <select
        id={id}
        className="select"
        value={shown}
        onChange={(e) => onChange(e.target.value)}
        aria-describedby={hint ? `${id}-hint` : undefined}
      >
        {options.map((z) => (
          <option key={z.value} value={z.value}>
            {z.label}
          </option>
        ))}
      </select>
      {hint ? (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}
