// config.js
// Semua angka pengaturan ada di satu tempat, dan bisa diubah lewat environment variable.

function number(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

export const config = {
  port: number("PORT", 8080),

  // Catatan paling rendah yang ditulis: debug, info, warn, atau error.
  logLevel: process.env.LOG_LEVEL ?? "info",

  // Alamat service. Kuncinya dipakai oleh proxy, breaker, dan pesan error.
  services: {
    product: {
      name: "product-service",
      url: process.env.PRODUCT_URL ?? "http://localhost:3000",
    },
    cart: {
      name: "cart-service",
      url: process.env.CART_URL ?? "http://localhost:3001",
    },
    review: {
      name: "review-service",
      url: process.env.REVIEW_URL ?? "http://localhost:3002",
    },
    order: {
      name: "order-service",
      url: process.env.ORDER_URL ?? "http://localhost:3003",
    },
  },

  // Batas diam saat request diteruskan apa adanya oleh proxy (ms).
  proxyTimeoutMs: number("PROXY_TIMEOUT_MS", 3000),

  // Pemanggilan yang dilakukan gateway sendiri, misalnya untuk /catalog.
  upstreamTimeoutMs: number("UPSTREAM_TIMEOUT_MS", 800), // batas satu percobaan
  retries: number("UPSTREAM_RETRIES", 2), // percobaan ulang, di luar percobaan pertama
  retryBaseMs: number("RETRY_BASE_MS", 100),
  retryCapMs: number("RETRY_CAP_MS", 1000),
  budgetMs: number("REQUEST_BUDGET_MS", 2500), // batas total semua percobaan

  // Circuit breaker.
  breakerThreshold: number("BREAKER_THRESHOLD", 5), // gagal berturut-turut sebelum terbuka
  breakerResetMs: number("BREAKER_RESET_MS", 10000), // lama terbuka sebelum mencoba lagi

  // Data cadangan boleh dipakai selama umurnya belum melewati batas ini.
  staleMaxMs: number("STALE_MAX_MS", 10 * 60 * 1000),
};
