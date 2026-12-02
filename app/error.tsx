"use client";
export default function ErrorBoundary({
  reset,
}: {
  error: Error;
  reset: () => void;
}) {
  return (
    <main className="page-loading">
      <h1>This connection needs another try.</h1>
      <p>Your saved progress is safe.</p>
      <button className="button forest" onClick={reset}>
        Try again
      </button>
      <a className="button quiet" href="/dashboard">
        Return to your workspace
      </a>
    </main>
  );
}
