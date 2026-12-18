import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { makeReadiness } from "../platform/readiness";
import { pool } from "@workspace/db";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(HealthCheckResponse.parse({ status: "ok" }));
});

router.get(
  "/readyz",
  makeReadiness(() => pool.connect()),
);

export default router;
