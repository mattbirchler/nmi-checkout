export function Unavailable() {
  return (
    <div className="notice-page">
      <main className="notice-card">
        <h1>This checkout isn't available</h1>
        <p>The link may be wrong or the checkout may have been removed. Contact the business that sent it to you.</p>
      </main>
    </div>
  );
}

/** The checkout may well be there: the request for it failed (no connection, or the server in trouble). */
export function LoadFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="notice-page">
      <main className="notice-card">
        <h1>Couldn't load this page</h1>
        <p>Check your connection and try again.</p>
        <button type="button" className="notice-action" onClick={onRetry}>Try again</button>
      </main>
    </div>
  );
}
