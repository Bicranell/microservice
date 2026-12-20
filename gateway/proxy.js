// proxy.js
// Meneruskan request ke satu service, dengan batas waktu dan jawaban error yang rapi.
import { Router } from "express";
import { createProxyMiddleware } from "http-proxy-middleware";
import { config } from "./config.js";
import { UpstreamError, sendFailure } from "./failures.js";
import { CircuitOpenError } from "./failures.js";
import { upstreams } from "./upstream.js";
import { log } from "./logger.js";
import { metrics } from "./metrics.js";
export function serviceProxy({ path, service, forwardIdentity }) {
  const { name, url } = config.services[service];
  const { breaker } = upstreams[service];
  // Mencatat hasil request ke breaker. Hanya yang pertama dihitung.
  function settle(req, ok) {
    if (req.circuitSettled) return;
    req.circuitSettled = true;
    metrics.upstreamCalls.inc({ upstream: name, outcome: ok ? "ok" : "error" });
    metrics.upstreamDuration.observe(
      { upstream: name },
      (Date.now() - req.startedAt) / 1000,
    );
    if (ok) breaker.recordSuccess();
    else breaker.recordFailure();
  }
  // Pintu masuk: kalau circuit sedang terbuka, tolak sebelum menyentuh service.
  function guard(req, res, next) {
    if (!breaker.tryAcquire()) {
      log.warn("request ditolak circuit breaker", {
        upstream: name,
        retryAfterMs: breaker.snapshot().retryAfterMs,
      });
      metrics.upstreamCalls.inc({ upstream: name, outcome: "rejected" });
      return sendFailure(
        res,
        new CircuitOpenError(name, breaker.snapshot().retryAfterMs),
      );
    }
    // Client memutus koneksi sebelum ada hasil: kembalikan jatah percobaan.
    res.on("close", () => {
      if (!req.circuitSettled) breaker.release();
    });
    next();
  }
  const proxy = createProxyMiddleware({
    target: url,
    changeOrigin: true,
    pathFilter: path,
    proxyTimeout: config.proxyTimeoutMs, // batas diam menunggu jawaban dari service
    on: {
      proxyReq: forwardIdentity,
      // Service menjawab. Status 5xx dihitung gagal, selain itu dianggap sehat.
      proxyRes: (proxyRes, req) => settle(req, proxyRes.statusCode < 500),
      error: (error, req, res) => {
        // Saat timeout, http-proxy memutus koneksi sehingga errornya ECONNRESET.
        // Bedakan dari reset sungguhan lewat lamanya menunggu.
        const waited = Date.now() - req.startedAt;
        const timeout =
          error.code === "ECONNRESET" && waited >= config.proxyTimeoutMs - 50;
        const failure = new UpstreamError(
          `${name} ${error.code ?? error.message}`,
          {
            service: name,
            code: timeout ? "TIMEOUT" : "NETWORK",
          },
        );
        log.warn("proxy gagal menghubungi service", {
          upstream: name,
          code: failure.code,
          ms: waited,
        });
        settle(req, false);
        sendFailure(res, failure);
      },
    },
  });
  const router = Router();
  router.use(path, (req, res, next) => {
    req.startedAt = Date.now();
    next();
  });
  router.use(path, guard);
  router.use(proxy);
  return router;
}
