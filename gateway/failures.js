// failures.js
// Bentuk error untuk kegagalan service, dan cara mengubahnya menjadi jawaban HTTP.
export class UpstreamError extends Error {
  constructor(
    message,
    { service, status = 0, code = "NETWORK", retryAfterMs } = {},
  ) {
    super(message);
    this.name = "UpstreamError";
    this.service = service; // nama service, misalnya 'review-service'
    this.status = status; // status HTTP dari service, 0 kalau tidak ada jawaban sama sekali
    this.code = code; // 'TIMEOUT', 'NETWORK', atau 'HTTP'
    this.retryAfterMs = retryAfterMs; // dari header Retry-After, kalau ada
  }
}
export class CircuitOpenError extends Error {
  constructor(service, retryAfterMs) {
    super(`Circuit breaker ${service} sedang terbuka`);
    this.name = "CircuitOpenError";
    this.service = service;
    this.retryAfterMs = retryAfterMs;
  }
}
// Mengubah error menjadi status dan pesan untuk client. Mengembalikan null kalau
// error-nya bukan kegagalan service.
export function describeFailure(error) {
  if (error instanceof CircuitOpenError) {
    return {
      status: 503,
      headers: {
        "Retry-After": String(
          Math.max(1, Math.ceil(error.retryAfterMs / 1000)),
        ),
      },
      message: `${error.service} sedang tidak tersedia, coba lagi sebentar lagi`,
    };
  }
  if (error instanceof UpstreamError) {
    const timeout = error.code === "TIMEOUT";
    return {
      status: timeout ? 504 : 502,
      headers: {},
      message: timeout
        ? `${error.service} terlalu lama menjawab`
        : `${error.service} sedang bermasalah`,
    };
  }
  return null;
}
export function sendFailure(res, error) {
  const failure = describeFailure(error);
  if (!failure) return false;
  // Kalau jawaban sudah mulai dikirim, status tidak bisa diubah lagi. Tutup saja.
  if (res.headersSent) {
    res.end();
    return true;
  }
  res
    .set(failure.headers)
    .status(failure.status)
    .json({ message: failure.message });
  return true;
}
