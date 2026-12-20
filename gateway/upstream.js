// upstream.js
// Client untuk memanggil service dari dalam gateway (bukan lewat proxy).
// Urutan lapisannya: retry paling luar, lalu circuit breaker, lalu timeout.
import { config } from "./config.js";
import { propagationHeaders } from "./context.js";
import { CircuitOpenError, UpstreamError } from "./failures.js";
import { log } from "./logger.js";
import { metrics, registry } from "./metrics.js";
import { createBreaker, retry } from "./resilience.js";
const RETRYABLE_STATUS = new Set([408, 429, 502, 503, 504]);
// Service bermasalah: tidak menjawab, atau menjawab 5xx. Jawaban 4xx berarti
// request-nya yang salah, bukan service-nya.
export const isServiceFailure = (error) =>
  error instanceof UpstreamError && (error.status === 0 || error.status >= 500);
// Hanya kegagalan sementara yang pantas diulang. Status 500 sengaja tidak termasuk.
export const isRetryable = (error) =>
  error instanceof UpstreamError &&
  (error.status === 0 || RETRYABLE_STATUS.has(error.status));
// Retry-After bisa berupa jumlah detik atau tanggal HTTP.
function parseRetryAfter(value) {
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}
// Satu percobaan: satu panggilan dengan batas waktu sendiri.
async function attempt(service, url, timeoutMs, headers) {
  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        ...propagationHeaders(),
        ...headers,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      response.body?.cancel().catch(() => {});
      throw new UpstreamError(`${service} menjawab ${response.status}`, {
        service,
        status: response.status,
        code: "HTTP",
        retryAfterMs: parseRetryAfter(response.headers.get("retry-after")),
      });
    }
    // Membaca body juga ikut dibatasi oleh timeout yang sama.
    return await response.json();
  } catch (error) {
    if (error instanceof UpstreamError) throw error;
    const timeout = error.name === "TimeoutError";
    throw new UpstreamError(
      `${service} ${timeout ? "terlalu lama menjawab" : "tidak dapat dihubungi"}`,
      {
        service,
        code: timeout ? "TIMEOUT" : "NETWORK",
      },
    );
  }
}
function onBreakerChange({ name, from, to }) {
  log[to === "open" ? "warn" : "info"]("circuit breaker berpindah keadaan", {
    upstream: name,
    from,
    to,
  });
  metrics.breakerTransitions.inc({ upstream: name, to });
}
// Satu percobaan dicatat sebagai: ok, error (service bermasalah), atau rejected (ditolak breaker).
async function measure(upstream, task) {
  const started = performance.now();
  let outcome = "ok";
  try {
    return await task();
  } catch (error) {
    outcome =
      error instanceof CircuitOpenError
        ? "rejected"
        : isServiceFailure(error)
          ? "error"
          : "ok";
    throw error;
  } finally {
    metrics.upstreamCalls.inc({ upstream, outcome });
    if (outcome !== "rejected")
      metrics.upstreamDuration.observe(
        { upstream },
        (performance.now() - started) / 1000,
      );
  }
}
export function createUpstream(key) {
  const { name, url } = config.services[key];
  const breaker = createBreaker({
    name,
    failureThreshold: config.breakerThreshold,
    resetMs: config.breakerResetMs,
    isFailure: isServiceFailure,
    onStateChange: onBreakerChange,
  });
  // Hanya GET. Method yang mengubah data tidak boleh diulang begitu saja.
  function get(path, { headers, budgetMs = config.budgetMs } = {}) {
    return retry(
      ({ remainingMs }) => {
        // Satu percobaan tidak boleh melewati sisa anggaran total.
        const timeoutMs = Math.min(config.upstreamTimeoutMs, remainingMs);
        return measure(name, () =>
          breaker.execute(() => attempt(name, url + path, timeoutMs, headers)),
        );
      },
      {
        retries: config.retries,
        baseMs: config.retryBaseMs,
        capMs: config.retryCapMs,
        budgetMs,
        shouldRetry: isRetryable,
        onRetry: (event) => {
          log.warn("mengulang panggilan ke service", {
            upstream: name,
            path,
            attempt: event.attempt,
            delayMs: event.delayMs,
            status: event.error.status,
            code: event.error.code,
          });
          metrics.retries.inc({ upstream: name });
        },
      },
    );
  }
  return { name, url, get, breaker };
}
export const upstreams = {
  product: createUpstream("product"),
  cart: createUpstream("cart"),
  review: createUpstream("review"),
  order: createUpstream("order"),
};
// Keadaan breaker sebagai angka, dibaca setiap kali /metrics dipanggil: 0 closed, 1 half-open, 2 open.
const STATE_VALUE = { closed: 0, "half-open": 1, open: 2 };
registry.gauge(
  "gateway_breaker_state",
  "Keadaan circuit breaker: 0 closed, 1 half-open, 2 open.",
  () =>
    Object.values(upstreams).map(({ name, breaker }) => ({
      labels: { upstream: name },
      value: STATE_VALUE[breaker.snapshot().state],
    })),
);
