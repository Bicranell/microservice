import { Link } from "react-router-dom";
import { formatRupiah } from "../utils/format";
import StarRating from "./StarRating";
import ProductImage from "./ProductImage";
export default function ProductCard({ product }) {
  const { id, name, price, stock, rating } = product;
  const average = Number(rating?.average_rating) || 0;
  const total = Number(rating?.total_reviews) || 0;
  const link = (
    <Link
      to={`/products/${id}`}
      className="outline-none after:absolute after:inset-0 after:z-10 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-emerald-700"
    >
      {name}
    </Link>
  );

  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded-xl border border-stone-200 bg-white p-3 shadow-sm transition-all duration-300 hover:-translate-y-1 hover:border-emerald-400/70 hover:shadow-lg">
      {/* Product Image */}
      <div className="relative aspect-[4/4.2] w-full overflow-hidden rounded-lg bg-stone-50">
        <ProductImage product={product} className="h-full w-full" />

        {/* Stock Badge */}
        <span className="absolute left-2 top-2 z-[1] rounded-md bg-white/95 px-2.5 py-1 text-[9px] font-bold uppercase tracking-wider text-emerald-800 shadow-sm">
          Stok {stock}
        </span>
      </div>

      {/* Product Information */}
      <div className="flex flex-1 flex-col pt-3">
        <h3 className="line-clamp-2 min-h-[2.8rem] text-left font-display text-base font-semibold uppercase leading-snug tracking-wide text-stone-900 transition-colors group-hover:text-emerald-800">
          {link}
        </h3>

        {/* Rating */}
        <div className="mt-2 min-h-5">
          {total > 0 ? (
            <StarRating average={average} total={total} compact />
          ) : (
            <span className="text-[10px] text-stone-400">Belum ada rating</span>
          )}
        </div>

        {/* Price */}
        <div className="mt-auto border-t border-stone-100 pt-3">
          <p className="mb-1 text-[9px] font-medium uppercase tracking-[0.15em] text-stone-400">
            Harga
          </p>
          <span className="block text-base font-bold tracking-tight text-emerald-800">
            {formatRupiah(price)}
          </span>
        </div>
      </div>
    </article>
  );
}
