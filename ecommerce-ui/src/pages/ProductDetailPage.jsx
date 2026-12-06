import { useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";

import { getProductDetail } from "../api/aggregate";
import { addToCart } from "../api/cartApi";
import { deleteProduct } from "../api/productApi";

import ProductImage from "../components/ProductImage";
import AsyncView from "../components/AsyncView";
import ReviewForm from "../components/ReviewForm";
import StarRating from "../components/StarRating";

import { useAsync } from "../hooks/useAsync";
import { describeError, formatRupiah } from "../utils/format";

const ALERT_STYLES = {
  success: "border border-emerald-200 bg-emerald-50 text-emerald-800",
  error: "border border-rose-200 bg-rose-50 text-rose-700",
};

const stepBtn =
  "grid h-11 w-11 place-items-center text-lg text-stone-700 transition hover:bg-emerald-700 hover:text-white";

export default function ProductDetailPage() {
  const { id } = useParams();

  // Mengambil user dari AuthContext
  const { user } = useAuth();

  const navigate = useNavigate();
  const location = useLocation();

  // Mengambil detail produk
  const { loading, data, error, reload } = useAsync(
    () => getProductDetail(id),
    [id],
  );

  const [quantity, setQuantity] = useState("1");
  const [cartMessage, setCartMessage] = useState(null);

  // Menambahkan produk ke keranjang
  async function handleAddToCart() {
    // Jika belum login, arahkan ke halaman login
    if (!user) {
      navigate("/login", {
        state: { from: location.pathname },
      });
      return;
    }

    const amount = Math.max(1, Number(quantity) || 1);

    setCartMessage(null);

    try {
      await addToCart(user.id, Number(id), amount);

      window.dispatchEvent(new Event("cart-updated"));

      setCartMessage({
        type: "success",
        text: "Produk berhasil dimasukkan ke keranjang.",
      });
    } catch (err) {
      setCartMessage({
        type: "error",
        text: describeError(err),
      });
    }
  }

  // Menghapus produk (khusus admin)
  async function handleDelete() {
    const confirmed = window.confirm(
      "Apakah kamu yakin ingin menghapus produk ini?",
    );

    if (!confirmed) return;

    setCartMessage(null);

    try {
      await deleteProduct(id);
      navigate("/");
    } catch (err) {
      setCartMessage({
        type: "error",
        text: describeError(err),
      });
    }
  }

  return (
    <main className="min-h-screen bg-[#FAF8F5] pb-20">
      <section className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
        {/* Kembali */}
        <Link
          to="/"
          className="inline-flex items-center gap-2 rounded-lg border border-stone-200/90 bg-white px-3.5 py-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-stone-600 transition hover:border-emerald-700 hover:text-emerald-800"
        >
          <span className="text-sm">←</span>
          Kembali ke daftar produk
        </Link>

        <AsyncView loading={loading} error={error} onRetry={reload}>
          {data && (
            <div className="mt-6 space-y-16">
              {/* Informasi Produk */}
              <section className="grid gap-6 lg:grid-cols-2">
                {/* Gambar Produk */}
                <div className="aspect-square w-full overflow-hidden rounded-lg border border-stone-200/80 bg-[#F2EFE9]">
                  <ProductImage
                    product={data.product}
                    className="h-full w-full"
                  />
                </div>

                {/* Detail Produk */}
                <div className="flex min-w-0 flex-col rounded-lg border border-stone-200/80 bg-white p-6 shadow-xs sm:p-10">
                  <span className="w-fit rounded-lg bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.22em] text-emerald-800">
                    Detail Produk
                  </span>

                  <h1 className="font-display mt-3 text-4xl leading-[1.08] text-stone-900 sm:text-5xl">
                    {data.product.name}
                  </h1>

                  {/* Rating */}
                  {data.reviews && (
                    <div className="mt-4">
                      <StarRating
                        average={data.reviews.summary.average_rating}
                        total={data.reviews.summary.total_reviews}
                      />
                    </div>
                  )}

                  {/* Harga */}
                  <p className="font-display mt-6 text-3xl font-bold text-orange-700 sm:text-4xl">
                    {formatRupiah(data.product.price)}
                  </p>

                  {/* Deskripsi dan Stok */}
                  <dl className="mt-8 space-y-5 border-t border-stone-200/80 pt-8 text-sm">
                    <div className="grid grid-cols-[6.5rem_1fr] gap-4">
                      <dt className="text-[10px] font-semibold uppercase tracking-[0.2em] text-stone-400">
                        Deskripsi
                      </dt>

                      <dd className="leading-7 text-stone-600">
                        {data.product.description}
                      </dd>
                    </div>

                    <div className="grid grid-cols-[6.5rem_1fr] items-center gap-4">
                      <dt className="text-[10px] font-semibold uppercase tracking-[0.2em] text-stone-400">
                        Stok
                      </dt>

                      <dd className="font-semibold text-emerald-800">
                        {data.product.stock} tersedia
                      </dd>
                    </div>

                    {/* Kuantitas */}
                    <div className="grid grid-cols-[6.5rem_1fr] items-center gap-4">
                      <dt className="text-[10px] font-semibold uppercase tracking-[0.2em] text-stone-400">
                        Kuantitas
                      </dt>

                      <dd>
                        <div className="inline-flex items-stretch overflow-hidden rounded-lg border border-stone-300 bg-[#FAF8F5]">
                          <button
                            type="button"
                            aria-label="Kurangi jumlah"
                            onClick={() =>
                              setQuantity(
                                String(
                                  Math.max(1, (Number(quantity) || 1) - 1),
                                ),
                              )
                            }
                            className={stepBtn}
                          >
                            &minus;
                          </button>

                          <input
                            type="number"
                            min="1"
                            value={quantity}
                            aria-label="Jumlah"
                            onChange={(e) => setQuantity(e.target.value)}
                            className="h-11 w-14 bg-white text-center text-sm font-semibold text-stone-900 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                          />

                          <button
                            type="button"
                            aria-label="Tambah jumlah"
                            onClick={() =>
                              setQuantity(String((Number(quantity) || 0) + 1))
                            }
                            className={stepBtn}
                          >
                            +
                          </button>
                        </div>
                      </dd>
                    </div>
                  </dl>

                  {/* Tombol Aksi */}
                  <div className="mt-auto flex flex-col gap-3 pt-10 sm:flex-row">
                    {/* Tombol Keranjang */}
                    <button
                      type="button"
                      onClick={handleAddToCart}
                      className="h-12 w-full rounded-lg bg-emerald-700 px-10 text-[11px] font-semibold uppercase tracking-[0.22em] text-white shadow-xs transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2 sm:w-auto"
                    >
                      Masukkan ke Keranjang
                    </button>

                    {/* Tombol Hapus khusus admin */}
                    {user?.role === "admin" && (
                      <button
                        type="button"
                        onClick={handleDelete}
                        className="h-12 w-full rounded-lg border border-rose-600 bg-rose-600 px-8 text-[11px] font-semibold uppercase tracking-[0.22em] text-white transition hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-600 focus-visible:ring-offset-2 sm:w-auto"
                      >
                        Hapus Produk
                      </button>
                    )}
                  </div>

                  {/* Pesan Keranjang / Error */}
                  {cartMessage && (
                    <p
                      role="status"
                      className={`mt-4 rounded-lg px-4 py-3 text-sm font-medium ${ALERT_STYLES[cartMessage.type]}`}
                    >
                      {cartMessage.text}
                    </p>
                  )}
                </div>
              </section>

              {/* Review */}
              <section className="grid items-start gap-6 lg:grid-cols-3">
                {/* Daftar Review */}
                <div className="lg:col-span-2">
                  <div className="mb-6">
                    <h2 className="font-display mt-1 text-3xl text-stone-900 sm:text-4xl">
                      Review Produk
                    </h2>
                  </div>

                  {data.reviews ? (
                    <ul className="divide-y divide-stone-200/80 rounded-lg border border-stone-200/80 bg-white px-6 shadow-xs sm:px-8">
                      {data.reviews.reviews.map((review) => (
                        <li
                          key={review.id}
                          className="flex flex-col items-start gap-3 py-6"
                        >
                          <StarRating
                            average={review.rating}
                            total={1}
                            compact
                          />

                          <p className="text-sm leading-7 text-stone-700">
                            {review.comment || (
                              <em className="text-stone-400">Tanpa komentar</em>
                            )}
                          </p>

                          <small className="rounded-lg bg-stone-100 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-stone-500">
                            User {review.user_id},{" "}
                            {new Date(review.created_at).toLocaleDateString(
                              "id-ID",
                            )}
                          </small>
                        </li>
                      ))}

                      {data.reviews.reviews.length === 0 && (
                        <li className="py-12 text-center text-sm text-stone-400">
                          Belum ada review.
                        </li>
                      )}
                    </ul>
                  ) : (
                    <p className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
                      Review tidak dapat dimuat saat ini.
                    </p>
                  )}
                </div>

                {/* Form Review */}
                <div className="rounded-lg border border-stone-200/80 bg-white p-6 shadow-xs sm:p-8 lg:sticky lg:top-24">
                  <ReviewForm productId={Number(id)} onCreated={reload} />
                </div>
              </section>
            </div>
          )}
        </AsyncView>
      </section>
    </main>
  );
}
