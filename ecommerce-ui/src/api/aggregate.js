import { getCart } from "./cartApi";
import { request } from "./http";
import { getProduct } from "./productApi";
import { getProductReviews } from "./reviewApi";
const PRODUCT_URL = import.meta.env.VITE_PRODUCT_URL;
// Daftar produk beserta ringkasan rating.
// Penggabungannya dikerjakan gateway lewat /catalog, jadi browser cukup 1 panggilan.
// meta.stale: daftar produk berasal dari cadangan. meta.degraded: service yang sedang bermasalah.
export async function getProductsWithRating() {
  const { data, meta } = await request(PRODUCT_URL, "/catalog");
  return { products: data, meta };
}

// Detail satu produk beserta review-nya.
// Produk wajib ada, review boleh gagal.

export async function getProductDetail(productId) {
  const [productResult, reviewResult] = await Promise.allSettled([
    getProduct(productId),
    getProductReviews(productId),
  ]);
  if (productResult.status === "rejected") throw productResult.reason;
  return {
    product: productResult.value,
    reviews: reviewResult.status === "fulfilled" ? reviewResult.value : null,
  };
}

// Isi keranjang beserta nama dan harga tiap produk.
// Cart-service hanya menyimpan product_id, jadi detail produk diambil satu per satu.

export async function getCartDetail(userId) {
  const cart = await getCart(userId);
  const items = await Promise.all(
    cart.items.map(async (item) => {
      try {
        const product = await getProduct(item.product_id);

        return { ...item, product };
      } catch {
        // produk sudah dihapus, atau product-service sedang bermasalah.
        return { ...item, product: null };
      }
    }),
  );

  const totalPrice = items.reduce(
    (sum, item) =>
      sum + (item.product ? Number(item.product.price) * item.quantity : 0),
    0,
  );
  return { items, totalPrice };
}
