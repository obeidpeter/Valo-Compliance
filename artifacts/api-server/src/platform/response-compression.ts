import type { RequestHandler } from "express";
import { gzipSync } from "node:zlib";

const MIN_COMPRESS_BYTES = 1024;
const COMPRESSIBLE_TYPE = /^(?:application\/json|text\/|application\/javascript|image\/svg\+xml)\b/i;

/**
 * Compresses buffered JSON and text API responses with gzip when the caller advertises support.
 * Skips already-compressed binaries (PDF, DOCX), tiny payloads, HEAD/204/304 responses, and
 * responses marked `Cache-Control: no-transform`.
 */
export const responseCompression: RequestHandler = (req, res, next) => {
  if (req.method === "HEAD") {
    next();
    return;
  }
  const accept = req.get("accept-encoding") ?? "";
  if (!/\bgzip\b/i.test(accept)) {
    next();
    return;
  }

  const originalSend = res.send.bind(res);
  res.send = ((body?: unknown) => {
    if (
      res.headersSent ||
      res.statusCode === 204 ||
      res.statusCode === 304 ||
      res.getHeader("Content-Encoding")
    ) {
      return originalSend(body);
    }
    const cacheControl = String(res.getHeader("Cache-Control") ?? "");
    if (/\bno-transform\b/i.test(cacheControl)) {
      return originalSend(body);
    }
    const contentType = String(res.getHeader("Content-Type") ?? "");
    if (!COMPRESSIBLE_TYPE.test(contentType)) {
      return originalSend(body);
    }
    const raw = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.isBuffer(body) ? body : null;
    if (!raw || raw.length < MIN_COMPRESS_BYTES) {
      return originalSend(body);
    }
    const compressed = gzipSync(raw);
    if (compressed.length >= raw.length) {
      return originalSend(body);
    }
    res.vary("Accept-Encoding");
    res.setHeader("Content-Encoding", "gzip");
    res.setHeader("Content-Length", String(compressed.length));
    return originalSend(compressed);
  }) as typeof res.send;

  next();
};
