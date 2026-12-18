"use client";

export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const home = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "") || "/";
  return (
    <html lang="en-NG">
      <head>
        <style>{`
          .valo-err-btn {
            min-height: 44px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            border-radius: 9999px;
            padding: 0.625rem 1.25rem;
            font-size: 0.9375rem;
            font-weight: 500;
            cursor: pointer;
          }
          .valo-err-btn:focus-visible {
            outline: 2px solid #1e4338;
            outline-offset: 2px;
          }
        `}</style>
      </head>
      <body
        style={{
          fontFamily: "'Instrument Sans', system-ui, -apple-system, sans-serif",
          backgroundColor: "#f7f4ee",
          color: "#252c2d",
          margin: 0,
          padding: "2rem 1.25rem",
        }}
      >
        <main
          role="alert"
          style={{
            maxWidth: "36rem",
            margin: "4rem auto",
            backgroundColor: "#fdfbf7",
            border: "1px solid #dfd8cc",
            borderRadius: "1rem",
            padding: "2rem",
          }}
        >
          <p
            style={{
              fontSize: "0.75rem",
              fontWeight: 600,
              letterSpacing: "0.1em",
              textTransform: "uppercase",
              color: "#576263",
              margin: 0,
            }}
          >
            Something went wrong
          </p>
          <h1 style={{ fontFamily: "Georgia, serif", fontSize: "1.875rem", margin: "0.5rem 0 0" }}>
            Valo could not finish loading this page
          </h1>
          <p style={{ fontSize: "0.9375rem", lineHeight: 1.6, color: "#576263", marginTop: "0.75rem" }}>
            Try loading the page again, or return to the home page.
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", marginTop: "1.5rem" }}>
            <button
              type="button"
              className="valo-err-btn"
              onClick={() => reset()}
              style={{
                backgroundColor: "#1e4338",
                color: "#f9f7f2",
                border: "none",
              }}
            >
              Try again
            </button>
            <button
              type="button"
              className="valo-err-btn"
              onClick={() => window.location.assign(home)}
              style={{
                backgroundColor: "transparent",
                color: "#252c2d",
                border: "1px solid #c9c0b2",
              }}
            >
              Go to home
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
