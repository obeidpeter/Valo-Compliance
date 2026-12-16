import type { RequestHandler } from "express";
import { clientAddress } from "./valo-proxy-boundary";

type ProbeConnection = { query: (text: string) => Promise<unknown>; release: (destroy?: boolean) => void };

/** One outstanding operation per API process. A late pool acquisition is released
 * without querying. A timed-out query destroys only its borrowed connection. */
export function makeReadiness(acquire: () => Promise<ProbeConnection>, timeout = 2000): RequestHandler {
  let active: Promise<boolean> | undefined;
  let lastCheckedAt = 0;
  let lastReady = false;
  let windowStart = Date.now();
  const requests = new Map<string, number>();
  const probe = () => {
    if (active) return active;
    if (lastCheckedAt > 0 && Date.now() - lastCheckedAt < 1000) return Promise.resolve(lastReady);
    let expired = false;
    let client: ProbeConnection | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const deadline = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => {
        expired = true;
        client?.release(true);
        client = undefined;
        resolve(false);
      }, timeout);
    });
    const check = async () => {
      try {
        client = await acquire();
        if (expired) return false;
        await client.query("SELECT 1");
        return !expired;
      } catch {
        client?.release(true);
        client = undefined;
        return false;
      } finally {
        client?.release();
        clearTimeout(timer);
        active = undefined;
      }
    };
    active = Promise.race([Promise.resolve().then(check), deadline]).then((ready) => {
      lastCheckedAt = Date.now();
      lastReady = ready;
      return ready;
    });
    return active;
  };
  return async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const now = Date.now();
    if (now - windowStart >= 60_000) {
      requests.clear();
      windowStart = now;
    }
    const client = clientAddress(req);
    const used = requests.get(client) ?? 0;
    if (used >= 60) {
      res.setHeader("Retry-After", String(Math.max(1, Math.ceil((windowStart + 60_000 - now) / 1000))));
      res.status(429).json({ status: "throttled" });
      return;
    }
    // Bounded LRU prevents memory growth without failing closed on unrelated orchestrator IPs.
    if (!used && requests.size >= 2048) {
      const oldest = requests.keys().next().value;
      if (oldest !== undefined) requests.delete(oldest);
    } else if (used) {
      requests.delete(client);
    }
    requests.set(client, used + 1);
    const ready = await probe();
    res.status(ready ? 200 : 503).json({ status: ready ? "ok" : "unavailable" });
  };
}
