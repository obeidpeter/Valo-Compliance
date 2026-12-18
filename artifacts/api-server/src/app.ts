import express, { type Express } from "express";
import { requestLogging } from "./platform/http-logging";
import { requestComplexityLimit } from "./platform/request-complexity";
import { notFound, onError } from "./platform/http-errors";
import { securityHeaders } from "./platform/security-headers";
import { responseCompression } from "./platform/response-compression";
import { productionGate } from "./platform/production-gate";
import { CLERK_PROXY_PATH, clerkProxyMiddleware } from "./middlewares/clerkProxyMiddleware";
import { identityMiddleware } from "./middlewares/identity";
import valoRouter from "./routes/valo";
import valoExportsRouter from "./routes/valo-exports";
import router from "./routes";
import { logger } from "./platform/logger";
import { requestReadQuota } from "./middlewares/valo-quota";
import { paystackWebhookRouter } from "./routes/valo-paystack-webhook";
import { emailWebhookRouter } from "./routes/valo-email-webhook";
import { oneClickUnsubscribeRouter } from "./routes/valo-unsubscribe";
import { securitySignals } from "./middlewares/valo-security-signals";
import { requestCounting } from "./middlewares/valo-request-counts";
import { configureProxyBoundary } from "./platform/valo-proxy-boundary";

const app: Express = express();
configureProxyBoundary(app);

app.use(requestLogging(logger));
app.disable("x-powered-by");
// Before anything else can answer, so every answer carries them (SEC-003).
app.use(securityHeaders);
app.use(responseCompression);
app.use((req, res, next) => {
  const sendJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode >= 400 && typeof body === "object" && body !== null && "error" in body) {
      res.setHeader("Cache-Control", "private, no-store");
      const code =
        "code" in body && typeof body.code === "string" && /^[A-Z][A-Z0-9_]{1,79}$/.test(body.code)
          ? body.code
          : "HTTP_" + res.statusCode;
      body = { ...body, code, requestId: String(req.id), message: body.error };
    }
    return sendJson(body);
  }) as typeof res.json;
  next();
});
// A production build is deliberately non-serving, before auth, webhooks and request bodies, unless it
// names the staging profile or the launch is approved (platform/production-gate.ts).
app.use(productionGate());
// Each of the API's own requests is counted for the alerts on failures and time (NFR-003); production,
// which answers only the health check until the launch, counts nothing until then.
app.use(requestCounting());
// Before every route, so each refusal is counted for the security alerts (SEC-008).
app.use(securitySignals());
app.use(CLERK_PROXY_PATH, clerkProxyMiddleware());
app.use(paystackWebhookRouter);
app.use(emailWebhookRouter);
// A mail service's one-click unsubscribe request (RFC 8058), which is no browser's and no member's either.
app.use(oneClickUnsubscribeRouter);
app.use(express.json({ limit: "128kb", inflate: false }));
app.use(requestComplexityLimit);
app.use(identityMiddleware());

app.use(requestReadQuota);
app.use("/api", router);
app.use("/api", valoRouter);
app.use("/api", valoExportsRouter);
// Any unmatched address on the API server is answered in JSON, never Express plain-text HTML (SEC-003).
app.use(notFound);
app.use(onError);

export default app;
