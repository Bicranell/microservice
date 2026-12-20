// tools/stubs.js
// Product-service dan review-service palsu dengan data tetap, untuk berlatih dan menguji
// tanpa MySQL dan MongoDB. Bentuk jawabannya sama dengan service asli.
//
// node tools/stubs.js  (product di 3000, review di 3002)

import http from "node:http";
import { pathToFileURL } from "node:url";

import { createLogger } from "../logger.js";

const products = [
  {
    id: 1,
    name: "Kopi Arabika 250g",
    description: "Kopi sangrai medium",
    price: "45000.00",
    stock: 30,
  },
  {
    id: 2,
    name: "Teh Hijau 100g",
    description: "Daun teh pilihan",
    price: "25000.00",
    stock: 12,
  },
  {
    id: 3,
    name: "Gula Aren 500g",
    description: "Gula aren cetak",
    price: "18000.00",
    stock: 50,
  },
];

const reviews = {
  1: [
    {
      id: "r1",
      product_id: 1,
      user_id: 1,
      rating: 5,
      comment: "Wangi dan segar",
      created_at: "2026-11-01T08:00:00Z",
    },
    {
      id: "r2",
      product_id: 1,
      user_id: 2,
      rating: 4,
      comment: "Enak",
      created_at: "2026-11-02T08:00:00Z",
    },
  ],
  2: [
    {
      id: "r3",
      product_id: 2,
      user_id: 2,
      rating: 5,
      comment: "",
      created_at: "2026-11-03T08:00:00Z",
    },
  ],
  3: [],
};

const summarize = (list) => ({
  average_rating: list.length
    ? list.reduce((sum, item) => sum + item.rating, 0) / list.length
    : 0,
  total_reviews: list.length,
});

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function productService(req, res) {
  const { pathname } = new URL(req.url, "http://stub");
  if (req.method !== "GET")
    return json(res, 405, { message: "Method tidak didukung stub" });
  if (pathname === "/products")
    return json(res, 200, { message: "Berhasil", data: products });

  const found = /^\/products\/(\d+)$/.exec(pathname);
  if (!found) return json(res, 404, { message: "Rute tidak ditemukan" });
  const product = products.find((item) => item.id === Number(found[1]));
  return product
    ? json(res, 200, { message: "Berhasil", data: product })
    : json(res, 404, { message: "Produk tidak ditemukan" });
}

function reviewService(req, res) {
  const { pathname } = new URL(req.url, "http://stub");
  const found = /^\/reviews\/product\/(\d+)$/.exec(pathname);
  if (req.method !== "GET" || !found)
    return json(res, 404, { message: "Rute tidak ditemukan" });
  const list = reviews[found[1]] ?? [];
  return json(res, 200, {
    message: "Berhasil",
    data: { summary: summarize(list), reviews: list },
  });
}

// Mencatat setiap request yang diterima, lengkap dengan X-Request-Id dari gateway.
function logged(name, handler, verbose) {
  if (!verbose) return handler;
  const log = createLogger({ service: name });
  return (req, res) => {
    const started = performance.now();
    res.on("close", () => {
      log[req.url === "/health" ? "debug" : "info"]("request selesai", {
        requestId: req.headers["x-request-id"],
        method: req.method,
        path: req.url,
        status: res.statusCode,
        ms: Math.round(performance.now() - started),
      });
    });
    handler(req, res);
  };
}

// Setiap service punya /health: jawaban cepat yang menandakan prosesnya hidup.
function withHealth(name, handler) {
  return (req, res) =>
    req.method === "GET" && req.url === "/health"
      ? json(res, 200, { status: "ok", service: name })
      : handler(req, res);
}

export function startStubs({
  productPort = 3000,
  reviewPort = 3002,
  verbose = false,
} = {}) {
  const product = withHealth("product-service", productService);
  const review = withHealth("review-service", reviewService);
  const servers = [
    http
      .createServer(logged("product-stub", product, verbose))
      .listen(productPort),
    http
      .createServer(logged("review-stub", review, verbose))
      .listen(reviewPort),
  ];
  return {
    stop: () =>
      Promise.all(
        servers.map(
          (server) =>
            new Promise((resolve) => {
              server.closeAllConnections();
              server.close(() => resolve());
            }),
        ),
      ),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const productPort = Number(process.env.PRODUCT_PORT ?? 3000);
  const reviewPort = Number(process.env.REVIEW_PORT ?? 3002);
  startStubs({ productPort, reviewPort, verbose: true });
  console.log(`Stub product di :${productPort}, stub review di :${reviewPort}`);
}
