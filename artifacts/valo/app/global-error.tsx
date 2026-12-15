"use client";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en-NG">
      <body style={{ fontFamily: "system-ui, sans-serif", margin: 0, padding: "2rem" }}>
        <main style={{ maxWidth: "36rem", margin: "4rem auto" }}>
          <h1>Something went wrong</h1>
          <p>Valo could not finish loading this page. Try again or return to the home page.</p>
          <div style={{ display: "flex", gap: "0.75rem", marginTop: "1.5rem" }}>
            <button type="button" onClick={() => reset()}>
              Try again
            </button>
            <button type="button" onClick={() => window.location.assign("/")}>
              Go to home
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
