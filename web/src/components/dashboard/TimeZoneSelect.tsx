'use client';

export interface ZoneOption {
  value: string;
  label: string;
}

/** A plain select of IANA zones. The options are built on the server (see zoneOptions) to keep hydration stable. */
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
  const options = zones.some((z) => z.value === value) ? zones : [{ value, label: value }, ...zones];
  return (
    <div className="field">
      <label className="label" htmlFor={id}>
        Time zone
      </label>
      <select
        id={id}
        className="select"
        value={value}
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
