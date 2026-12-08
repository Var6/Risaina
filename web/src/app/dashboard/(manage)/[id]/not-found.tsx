import Link from 'next/link';

export default function CelebrationNotFound() {
  return (
    <div className="card stack-sm">
      <h1 className="card-title">We couldn&apos;t find that</h1>
      <p className="muted">It may have been deleted, or it belongs to someone else.</p>
      <div>
        <Link className="btn btn-primary" href="/dashboard">
          Your celebrations
        </Link>
      </div>
    </div>
  );
}
