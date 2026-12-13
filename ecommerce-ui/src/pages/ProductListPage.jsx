import { getProductsWithRating } from "../api/aggregate";
import AsyncView from "../components/AsyncView";
import ProductCard from "../components/ProductCard";
import { useAsync } from "../hooks/useAsync";
import HeroSection from "../components/HeroSection";

function SectionHeading({ title }) {
  return (
    <div className="mb-8 border-b border-stone-200/80 pb-5">
      {/* <p className="inline-block rounded bg-orange-100/80 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.22em] text-orange-400">
          {eyebrow}
        </p> */}

      <h2 className="mt-2.5 text-2xl font-bold tracking-tight text-stone-900 sm:text-2xl">
        {title}
      </h2>
    </div>
  );
}

export default function ProductListPage() {
  const { loading, data, error, reload } = useAsync(getProductsWithRating);

  const sortedProducts = data?.products
    ? [...data.products].sort(
        (a, b) =>
          (b.rating?.average_rating ?? 0) - (a.rating?.average_rating ?? 0),
      )
    : [];

  // 3 produk terbaik
  const bestsellers = sortedProducts.slice(0, 3);

  // Semua produk
  const otherProducts = sortedProducts;

  return (
    <main className="min-h-screen bg-[#FAF8F5] pb-20">
      <div className="mx-auto max-w-7xl px-4 pt-8 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-7xl px-4 pt-8 sm:px-6 lg:px-8">
          <HeroSection />
        </div>

        <AsyncView loading={loading} error={error} onRetry={reload}>
          {data && (
            <>
              {data.meta?.stale && (
                <p className="alert alert-info">
                  Daftar produk ditampilkan dari data terakhir yang tersimpan.
                  Stok dan harga mungkin belum yang terbaru.
                </p>
              )}

              {/* PRODUK UNGGULAN */}
              <section className="mt-4">
                <SectionHeading title="Produk Unggulan" />

                <div className="grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-3">
                  {bestsellers.map((product) => (
                    <ProductCard key={product.id} product={product} />
                  ))}
                </div>
              </section>

              {/* PRODUK LAINNYA */}
              <section className="mt-12">
                <SectionHeading title="Produk Lainnya" />

                <div className="grid grid-cols-2 gap-4 sm:gap-6 lg:grid-cols-4">
                  {otherProducts.map((product) => (
                    <ProductCard key={product.id} product={product} />
                  ))}
                </div>
              </section>
            </>
          )}
        </AsyncView>
      </div>
    </main>
  );
}
