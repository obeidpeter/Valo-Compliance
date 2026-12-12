import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { pool } from "@workspace/db";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  res.json(HealthCheckResponse.parse({ status: "ok" }));
});

router.get("/readyz", async (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      pool.query("SELECT 1"),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("READYZ_TIMEOUT")), 2000);
        timer.unref();
      }),
    ]);
    res.json(HealthCheckResponse.parse({ status: "ok" }));
  } catch {
    // Readiness probe returns 503 whenever the database connection cannot answer within 2 seconds.
    res.status(503).json({ status: "unavailable" });
  } finally {
    if (timer) clearTimeout(timer);
  }
});

export default router;
