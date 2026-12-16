/**
 * Lightweight container/host liveness endpoint for the Next.js web server.
 * Makes zero backend API calls so container HEALTHCHECK probes never trigger SSR waterfalls.
 */
const ok = () =>
  Response.json(
    { status: "ok" },
    {
      status: 200,
      headers: {
        "cache-control": "private, no-store",
      },
    },
  );

export const dynamic = "force-dynamic";
export const GET = ok;
export const HEAD = () =>
  new Response(null, { status: 200, headers: { "cache-control": "private, no-store" } });
