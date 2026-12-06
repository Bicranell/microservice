import { useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { getCartDetail } from "../api/aggregate";
import { clearCart, removeCartItem, updateCartItem } from "../api/cartApi";
import AsyncView from "../components/AsyncView";
import { useAsync } from "../hooks/useAsync";
import { describeError, formatRupiah } from "../utils/format";

const stepBtn =
  "grid h-9 w-9 place-items-center text-stone-700 transition hover:bg-emerald-700 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-stone-700";

export default function CartPage() {
  // Mengambil user dari AuthContext
  const { user } = useAuth();
  const userId = user.id;

  // Mengambil detail keranjang berdasarkan user yang login
  const { loading, data, error, reload } = useAsync(
    () => getCartDetail(userId),
    [userId],
  );

  const [actionError, setActionError] = useState(null);

  async function run(action) {
    setActionError(null);

    try {
      await action();

      window.dispatchEvent(new Event("cart-updated"));

      reload();
    } catch (err) {
      setActionError(err);
    }
  }

  return (
    <main className="min-h-screen bg-[#FAF8F5] pb-20">
      <section className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6">
        {/* Header */}
        <div className="border-b border-stone-200/80 pb-5">
          <p className="inline-block rounded-lg bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.22em] text-emerald-800">
            User {userId}
          </p>

          <h1 className="font-display mt-2 text-3xl leading-none text-stone-900 sm:text-4xl">
            Keranjang Belanja
          </h1>
        </div>

        {/* Error */}
        {actionError && (
          <p
            role="alert"
            className="mt-6 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
          >
            {describeError(actionError)}
          </p>
        )}

        <AsyncView loading={loading} error={error} onRetry={reload}>
          {/* Keranjang kosong */}
          {data && data.items.length === 0 && (
            <div className="mt-10 rounded-lg border border-stone-200/80 bg-white px-6 py-20 text-center shadow-xs">
              <p className="font-display text-xl text-stone-800">
                Keranjang masih kosong.
              </p>
            </div>
          )}

          {/* Keranjang berisi produk */}
          {data && data.items.length > 0 && (
            <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-3">
              {/* Daftar produk */}
              <div className="space-y-4 lg:col-span-2">
                {data.items.map((item) => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-stone-200/90 bg-white p-6 shadow-xs"
                  >
                    <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
                      {/* Informasi produk */}
                      <div className="min-w-0 flex-1">
                        <h2 className="font-display text-xl uppercase tracking-[0.04em] text-stone-900 sm:text-2xl">
                          {item.product ? (
                            item.product.name
                          ) : (
                            <span className="font-sans text-base normal-case tracking-normal text-stone-400">
                              Produk tidak tersedia
                            </span>
                          )}
                        </h2>

                        <p className="mt-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-stone-400">
                          Harga satuan
                        </p>

                        <p className="mt-0.5 text-sm font-semibold text-orange-700">
                          {item.product
                            ? formatRupiah(item.product.price)
                            : "-"}
                        </p>
                      </div>

                      {/* Quantity dan hapus */}
                      <div className="flex items-center justify-between gap-4 sm:flex-col sm:items-end">
                        <div className="flex items-center overflow-hidden rounded-lg border border-stone-300 bg-[#FAF8F5]">
                          <button
                            type="button"
                            aria-label="Kurangi"
                            disabled={item.quantity <= 1}
                            onClick={() =>
                              run(() =>
                                updateCartItem(item.id, item.quantity - 1),
                              )
                            }
                            className={stepBtn}
                          >
                            &minus;
                          </button>

                          <span className="grid h-9 min-w-10 place-items-center bg-white px-2 text-sm font-semibold text-stone-900">
                            {item.quantity}
                          </span>

                          <button
                            type="button"
                            aria-label="Tambah"
                            onClick={() =>
                              run(() =>
                                updateCartItem(item.id, item.quantity + 1),
                              )
                            }
                            className={stepBtn}
                          >
                            +
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => run(() => removeCartItem(item.id))}
                          className="text-[10px] font-semibold uppercase tracking-[0.18em] text-stone-400 underline underline-offset-4 transition hover:text-rose-600"
                        >
                          Hapus
                        </button>
                      </div>
                    </div>

                    {/* Subtotal */}
                    <div className="mt-5 flex items-center justify-between border-t border-stone-200/80 pt-4">
                      <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-stone-400">
                        Subtotal
                      </span>

                      <span className="text-sm font-bold text-stone-900">
                        {item.product
                          ? formatRupiah(
                              Number(item.product.price) * item.quantity,
                            )
                          : "-"}
                      </span>
                    </div>
                  </div>
                ))}

                {/* Kosongkan keranjang */}
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={() => run(() => clearCart(userId))}
                    className="rounded-lg border border-rose-200 bg-rose-50/60 px-6 py-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-rose-700 transition hover:border-rose-600 hover:bg-rose-600 hover:text-white"
                  >
                    Kosongkan Keranjang
                  </button>
                </div>
              </div>

              {/* Ringkasan belanja */}
              <div className="relative z-0 h-fit self-start rounded-lg bg-emerald-900 p-5 text-stone-50 shadow-lg lg:sticky lg:top-24 lg:p-7">
                <h2 className="font-display text-2xl text-white sm:text-3xl">
                  Ringkasan Belanja
                </h2>

                <div className="mt-7 flex items-center justify-between">
                  <span className="text-xs uppercase tracking-[0.18em] text-emerald-200/80">
                    Total produk
                  </span>

                  <span className="rounded-lg bg-emerald-800 px-2.5 py-1 text-sm font-semibold text-white">
                    {data.items.length} produk
                  </span>
                </div>

                <div className="mt-6 border-t border-emerald-800 pt-6">
                  <p className="text-xs font-medium uppercase tracking-[0.18em] text-emerald-200/80">
                    Total pembayaran
                  </p>

                  <p className="font-display mt-2 text-3xl font-bold text-orange-300 sm:text-4xl">
                    {formatRupiah(data.totalPrice)}
                  </p>
                </div>
              </div>
            </div>
          )}
        </AsyncView>
      </section>
    </main>
  );
}
