'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { importGuests } from '@/app/dashboard/guests-actions';
import {
  addBatchResult,
  chunk,
  type ColumnMapping,
  emptySummary,
  fileProblem,
  guessMapping,
  IMPORT_FIELD_HINTS,
  IMPORT_FIELD_LABELS,
  IMPORT_FIELDS,
  IMPORT_LIMITS,
  type ImportField,
  type ImportSummary,
  type LocalProblem,
  looksLikeHeader,
  type PreparedRow,
  prepareRows,
  rowsProblem,
} from '@/lib/guest-import';
import { readSpreadsheet } from './read-spreadsheet';
import styles from '@/app/dashboard/dashboard.module.css';

type Step =
  | { kind: 'pick' }
  | { kind: 'map' }
  | { kind: 'checking'; done: number; total: number }
  | { kind: 'preview'; summary: ImportSummary }
  | { kind: 'importing'; done: number; total: number }
  | { kind: 'done'; summary: ImportSummary; total: number }
  | { kind: 'stopped'; summary: ImportSummary; nextBatch: number; message: string };

const fmt = (n: number) => n.toLocaleString('en-IN');

/**
 * Guests → "Import from a spreadsheet" (stage 5). Reads a .csv or .xlsx in the browser, lets the couple say which
 * column is which (guessed from the headers), checks the whole list with the API's dry run, then imports it in
 * batches of 500 with progress. Nothing is uploaded until they press Import.
 */
export function GuestImport({ celebrationId, onImported }: { celebrationId: string; onImported: () => void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<string[][]>([]);
  const [hasHeader, setHasHeader] = useState(true);
  const [mapping, setMapping] = useState<ColumnMapping>(() => guessMapping([]));
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [prepared, setPrepared] = useState<{ rows: PreparedRow[]; problems: LocalProblem[] }>({ rows: [], problems: [] });
  const headingRef = useRef<HTMLHeadingElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Move focus to each new step's heading, so keyboard and screen reader users follow along.
  useEffect(() => {
    if (open) headingRef.current?.focus();
  }, [step.kind, open]);

  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);
  const headers = hasHeader && rows[0] ? rows[0] : Array.from({ length: width }, () => '');
  const columnName = (i: number) => (headers[i]?.trim() ? headers[i].trim() : `Column ${i + 1}`);
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const sample = (i: number | null) => (i === null ? '' : (dataRows.find((r) => r[i]?.trim())?.[i] ?? '').trim());

  function reset() {
    setStep({ kind: 'pick' });
    setRows([]);
    setFileName('');
    setError(null);
    if (fileRef.current) fileRef.current.value = '';
  }

  async function pickFile(file: File | undefined) {
    setError(null);
    if (!file) return;
    const problem = fileProblem(file);
    if (problem) {
      setError(problem);
      return;
    }
    setReading(true);
    try {
      const read = await readSpreadsheet(file);
      const header = read.length > 0 && looksLikeHeader(read[0]);
      const tooMany = rowsProblem(read, header);
      if (tooMany) {
        setError(tooMany);
        return;
      }
      setRows(read);
      setHasHeader(header);
      setMapping(guessMapping(header ? read[0] : []));
      setFileName(file.name);
      setStep({ kind: 'map' });
    } catch {
      setError('We couldn’t read that file. If it’s from Excel or Google Sheets, save it again as .xlsx or CSV and try once more.');
    } finally {
      setReading(false);
    }
  }

  function toggleHeader(on: boolean) {
    setHasHeader(on);
    setMapping(guessMapping(on && rows[0] ? rows[0] : []));
  }

  async function check() {
    setError(null);
    if (mapping.name === null) {
      setError('Choose the column with your guests’ names.');
      document.getElementById(`${id}-map-name`)?.focus();
      return;
    }
    const ready = prepareRows(dataRows, mapping, hasHeader ? 2 : 1);
    setPrepared(ready);
    const batches = chunk(ready.rows);
    let summary = emptySummary();
    setStep({ kind: 'checking', done: 0, total: ready.rows.length });
    for (const [index, batch] of batches.entries()) {
      const res = await importGuests(celebrationId, batch.map((b) => b.row), true);
      if (!res.ok) {
        setError(res.message);
        setStep({ kind: 'map' });
        return;
      }
      summary = addBatchResult(summary, batch, res.data);
      setStep({ kind: 'checking', done: Math.min((index + 1) * IMPORT_LIMITS.chunk, ready.rows.length), total: ready.rows.length });
    }
    setStep({ kind: 'preview', summary });
  }

  async function runImport(fromBatch = 0, start: ImportSummary = emptySummary()) {
    setError(null);
    const batches = chunk(prepared.rows);
    const total = prepared.rows.length;
    let summary = start;
    setStep({ kind: 'importing', done: fromBatch * IMPORT_LIMITS.chunk, total });
    for (let index = fromBatch; index < batches.length; index++) {
      const res = await importGuests(celebrationId, batches[index].map((b) => b.row), false);
      if (!res.ok) {
        if (summary.created > 0) onImported();
        setStep({ kind: 'stopped', summary, nextBatch: index, message: res.message });
        return;
      }
      summary = addBatchResult(summary, batches[index], res.data);
      setStep({ kind: 'importing', done: Math.min((index + 1) * IMPORT_LIMITS.chunk, total), total });
    }
    onImported();
    setStep({ kind: 'done', summary, total });
  }

  if (!open) {
    return (
      <button type="button" className="btn btn-secondary btn-small" onClick={() => setOpen(true)} aria-expanded={false}>
        Import from a spreadsheet
      </button>
    );
  }

  const busy = step.kind === 'checking' || step.kind === 'importing';

  return (
    <section className={styles.import} aria-labelledby={`${id}-title`} aria-busy={busy || reading}>
      <div className="row-between">
        <h3 id={`${id}-title`} className={styles.guestName} ref={headingRef} tabIndex={-1}>
          {step.kind === 'pick'
            ? 'Import from a spreadsheet'
            : step.kind === 'map'
              ? 'Which column is which?'
              : step.kind === 'checking'
                ? 'Checking your list…'
                : step.kind === 'preview'
                  ? 'Ready to import'
                  : step.kind === 'importing'
                    ? 'Importing…'
                    : step.kind === 'done'
                      ? 'Import finished'
                      : 'Import stopped'}
        </h3>
        {!busy ? (
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={() => {
              reset();
              setOpen(false);
            }}
          >
            Close<span className="visually-hidden"> the import</span>
          </button>
        ) : null}
      </div>

      {error ? (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      ) : null}

      {step.kind === 'pick' ? (
        <div className="stack-sm">
          <p className="hint">
            A .csv or .xlsx file from Excel or Google Sheets, up to 2 MB and {fmt(IMPORT_LIMITS.rows)} guests. One guest
            or family per row. Your file stays on this device until you press Import.
          </p>
          <p className="hint">
            <a href="/guest-list-template.csv" download="risaina-guest-list.csv">
              Download a template
            </a>{' '}
            with the columns we read: Name, Phone, Email, Household, Party size, Events and Notes.
          </p>
          <div className="field">
            <label className="label" htmlFor={`${id}-file`}>
              Choose your file
            </label>
            <input
              ref={fileRef}
              id={`${id}-file`}
              className="input"
              type="file"
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              disabled={reading}
              onChange={(e) => pickFile(e.target.files?.[0])}
            />
          </div>
          {reading ? (
            <p className="hint" role="status">
              Reading your file…
            </p>
          ) : null}
        </div>
      ) : null}

      {step.kind === 'map' ? (
        <div className="stack-sm">
          <p className="hint">
            {fileName}: {fmt(dataRows.length)} {dataRows.length === 1 ? 'row' : 'rows'}. We guessed the columns from their
            names; change any that are wrong.
          </p>
          <label className="check">
            <input type="checkbox" checked={hasHeader} onChange={(e) => toggleHeader(e.target.checked)} />
            <span className="check-text">The first row has column names</span>
          </label>
          <div className={styles.mapGrid}>
            {IMPORT_FIELDS.map((field: ImportField) => (
              <div className="field" key={field}>
                <label className="label" htmlFor={`${id}-map-${field}`}>
                  {IMPORT_FIELD_LABELS[field]}
                  {field === 'name' ? null : <span className="optional"> (optional)</span>}
                </label>
                <select
                  id={`${id}-map-${field}`}
                  className="select"
                  value={mapping[field] === null ? '' : String(mapping[field])}
                  aria-describedby={`${id}-map-${field}-hint`}
                  onChange={(e) => {
                    const value = e.target.value === '' ? null : Number(e.target.value);
                    setMapping((m) => {
                      const next = { ...m };
                      // One column, one meaning: picking a column here frees it elsewhere.
                      for (const f of IMPORT_FIELDS) if (value !== null && next[f] === value) next[f] = null;
                      next[field] = value;
                      return next;
                    });
                  }}
                >
                  <option value="">{field === 'name' ? 'Choose a column' : 'Don’t import'}</option>
                  {Array.from({ length: width }, (_, i) => (
                    <option key={i} value={String(i)}>
                      {columnName(i)}
                    </option>
                  ))}
                </select>
                <p className="hint" id={`${id}-map-${field}-hint`}>
                  {mapping[field] !== null && sample(mapping[field]) ? `For example: ${sample(mapping[field])}. ` : ''}
                  {IMPORT_FIELD_HINTS[field]}
                </p>
              </div>
            ))}
          </div>
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={check}>
              Check the list
            </button>
            <button type="button" className="btn btn-ghost" onClick={reset}>
              Choose another file
            </button>
          </div>
        </div>
      ) : null}

      {step.kind === 'checking' || step.kind === 'importing' ? (
        <div className="stack-sm" role="status">
          <progress className={styles.progress} max={step.total || 1} value={step.done} aria-label={step.kind === 'checking' ? 'Checking' : 'Importing'} />
          <p className="hint">
            {step.kind === 'checking' ? 'Checked' : 'Imported'} {fmt(step.done)} of {fmt(step.total)} rows. The first batch can take
            up to a minute if the server is waking up.
          </p>
        </div>
      ) : null}

      {step.kind === 'preview' ? (
        <div className="stack-sm">
          <p>
            <strong>
              {step.summary.created === 0
                ? 'No new guests to add.'
                : `${fmt(step.summary.created)} ${step.summary.created === 1 ? 'guest' : 'guests'} will be added.`}
            </strong>
          </p>
          <ResultLists summary={step.summary} problems={prepared.problems} />
          <div className="row">
            {step.summary.created > 0 ? (
              <button type="button" className="btn btn-primary" onClick={() => runImport()}>
                Import {fmt(step.summary.created)} {step.summary.created === 1 ? 'guest' : 'guests'}
              </button>
            ) : null}
            <button type="button" className="btn btn-ghost" onClick={() => setStep({ kind: 'map' })}>
              Change the columns
            </button>
            <button type="button" className="btn btn-ghost" onClick={reset}>
              Choose another file
            </button>
          </div>
        </div>
      ) : null}

      {step.kind === 'done' ? (
        <div className="stack-sm">
          <div className="alert alert-success" role="status">
            {step.summary.created === 0
              ? 'No new guests were added.'
              : `${fmt(step.summary.created)} ${step.summary.created === 1 ? 'guest was' : 'guests were'} added to your list.`}
          </div>
          <ResultLists summary={step.summary} problems={prepared.problems} />
          <div className="row">
            <button type="button" className="btn btn-secondary" onClick={reset}>
              Import another file
            </button>
          </div>
        </div>
      ) : null}

      {step.kind === 'stopped' ? (
        <div className="stack-sm">
          <div className="alert alert-error" role="alert">
            <p>{step.message}</p>
            <p>
              {fmt(step.summary.created)} {step.summary.created === 1 ? 'guest was' : 'guests were'} added before it stopped.
              Trying again carries on with the rest.
            </p>
          </div>
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={() => runImport(step.nextBatch, step.summary)}>
              Try again
            </button>
            <button type="button" className="btn btn-ghost" onClick={reset}>
              Start over
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function ResultLists({ summary, problems }: { summary: ImportSummary; problems: LocalProblem[] }) {
  const skipped = [...problems.map((p) => ({ sheetRow: p.sheetRow, name: p.name, reason: p.reason })), ...summary.skipped].sort(
    (a, b) => a.sheetRow - b.sheetRow,
  );
  return (
    <>
      {summary.duplicates.length > 0 ? (
        <details className={styles.importList}>
          <summary>
            {fmt(summary.duplicates.length)} {summary.duplicates.length === 1 ? 'looks like a guest' : 'look like guests'} you already have
            (skipped, nothing is merged)
          </summary>
          <ul>
            {summary.duplicates.map((d) => (
              <li key={`d${d.sheetRow}`}>
                Row {d.sheetRow}: {d.name || 'a guest'}
                {d.ofSheetRow !== null ? ` (same as row ${d.ofSheetRow} of this file)` : ' (already on your list)'}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {skipped.length > 0 ? (
        <details className={styles.importList} open={skipped.length <= 5}>
          <summary>{fmt(skipped.length)} skipped</summary>
          <ul>
            {skipped.map((s) => (
              <li key={`s${s.sheetRow}`}>
                Row {s.sheetRow}
                {s.name ? ` (${s.name})` : ''}: {s.reason}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}
