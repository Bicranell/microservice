import express from "express";
import cors from "cors";
import { createProxyMiddleware, fixRequestBody } from "http-proxy-middleware";
import { authenticate, login, rejectUnauthenticated } from "./auth.js";
import { authorize } from "./policy.js";
import { rateLimit } from "express-rate-limit";

const PORT = process.env.PORT ?? 8080;
const PRODUCT_URL = process.env.PRODUCT_URL ?? "http://localhost:3000";
const CART_URL = process.env.CART_URL ?? "http://localhost:3001";
const REVIEW_URL = process.env.REVIEW_URL ?? "http://localhost:3002";
const ORDER_URL = process.env.ORDER_URL ?? "http://localhost:3003";

const app = express();
app.use(cors());

// Login dan profil dijawab oleh gateway sendiri, bukan diteruskan ke service.
const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.LOGIN_LIMIT ?? 10),
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    message: "Terlalu banyak percobaan login, coba lagi sebentar lagi",
  },
});
app.post("/auth/login", loginLimiter, express.json(), login);
app.get("/auth/me", authenticate, (req, res) => {
  if (!req.user) return rejectUnauthenticated(req, res);
  res.json({ message: "Berhasil mengambil profil", data: req.user });
});

// Semua request lainnya: baca token dulu.
app.use(authenticate);
app.use(authorize);

// Sebelum diteruskan, buang header identitas dari client, lalu isi dengan
// identitas yang sudah diverifikasi gateway.
function forwardIdentity(proxyReq, req) {
  proxyReq.removeHeader("authorization");
  proxyReq.removeHeader("x-user-id");
  proxyReq.removeHeader("x-user-role");
  if (req.user) {
    proxyReq.setHeader("X-User-Id", String(req.user.id));
    proxyReq.setHeader("X-User-Role", req.user.role);
  }
  // Kalau body sudah dibaca gateway, kirim ulang ke service.
  fixRequestBody(proxyReq, req);
}

// Aggregation: produk beserta rating dalam satu response
app.get("/catalog", async (req, res) => {
  try {
    const productResponse = await fetch(`${PRODUCT_URL}/products`);
    if (!productResponse.ok) {
      return res
        .status(502)
        .json({ message: "Product service mengembalikan error" });
    }
    const { data: products } = await productResponse.json();
    const catalog = await Promise.all(
      products.map(async (product) => {
        try {
          const reviewResponse = await fetch(
            `${REVIEW_URL}/reviews/product/${product.id}`,
          );
          if (!reviewResponse.ok) throw new Error("review-service error");
          const { data } = await reviewResponse.json();
          return { ...product, rating: data.summary };
        } catch {
          // review-service bermasalah: produk tetap ditampilkan, hanya rating-nya kosong
          return { ...product, rating: null };
        }
      }),
    );
    res.json({ message: "Berhasil mengambil katalog", data: catalog });
  } catch {
    res.status(503).json({
      message: "Product service tidak dapat dihubungi, coba lagi nanti",
    });
  }
});

const routes = {
  "/products": PRODUCT_URL,
  "/carts": CART_URL,
  "/reviews": REVIEW_URL,
  "/orders": ORDER_URL,
};

for (const [path, target] of Object.entries(routes)) {
  app.use(
    createProxyMiddleware({
      target,
      changeOrigin: true,
      pathFilter: path,
      on: { proxyReq: forwardIdentity },
    }),
  );
}

app.use((error, req, res, next) => {
  if (error.type === "entity.parse.failed") {
    return res
      .status(400)
      .json({ message: "Body request harus berupa JSON yang valid" });
  }
  console.error(error);
  res.status(500).json({ message: "Terjadi kesalahan di gateway" });
});

app.listen(PORT, (error) => {
  if (error) {
    console.error(`Gateway gagal berjalan: ${error.message}`);
    process.exit(1);
  }
  console.log(`Gateway di http://localhost:${PORT}`);
});
