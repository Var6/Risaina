export default function DashboardLoading() {
  return (
    <div className="stack" aria-busy="true" aria-live="polite">
      <span className="visually-hidden">Loading…</span>
      <div className="skeleton" style={{ height: 18, width: 120 }} />
      <div className="skeleton" style={{ height: 44, width: 'min(420px, 80%)' }} />
      <div className="field-row">
        <div className="skeleton" style={{ height: 180 }} />
        <div className="skeleton" style={{ height: 180 }} />
      </div>
    </div>
  );
}
