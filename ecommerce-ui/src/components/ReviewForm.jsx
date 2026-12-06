import { useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { createReview } from "../api/reviewApi";
import { describeError } from "../utils/format";

export default function ReviewForm({ productId, onCreated }) {
  // Mengambil user dari AuthContext
  const { user } = useAuth();

  const userId = user?.id;

  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  async function handleSubmit(event) {
    event.preventDefault();

    // Pastikan pengguna sudah login
    if (!user) {
      setError(
        new Error("Silakan login terlebih dahulu untuk menulis review."),
      );
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      await createReview({
        productId,
        userId,
        rating,
        comment,
      });

      setComment("");
      onCreated();
    } catch (err) {
      setError(err);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="flex flex-col gap-5" onSubmit={handleSubmit}>
      {/* Header */}
      <div className="border-b border-stone-200/80 pb-4">
        <span className="inline-block rounded-lg bg-gray-50 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-gray-800">
          {user ? `User ${userId}` : "Pengunjung"}
        </span>

        <h3 className="mt-2 text-lg font-bold text-stone-900">Tulis Review</h3>
      </div>

      {/* Rating */}
      <label className="flex flex-col gap-2 text-sm font-semibold text-stone-700">
        Rating
        <select
          value={rating}
          onChange={(e) => setRating(Number(e.target.value))}
          className="h-11 w-full rounded-lg border border-stone-200 bg-[#FAF8F5] px-3 text-sm font-medium text-stone-800 outline-none transition focus:border-emerald-700 focus:bg-white focus:ring-2 focus:ring-emerald-700/15"
        >
          {[5, 4, 3, 2, 1].map((n) => (
            <option key={n} value={n}>
              {n} bintang
            </option>
          ))}
        </select>
      </label>

      {/* Komentar */}
      <label className="flex flex-col gap-2 text-sm font-semibold text-stone-700">
        Komentar
        <textarea
          rows="4"
          maxLength="1000"
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder="Bagaimana pengalamanmu menggunakan produk ini?"
          className="w-full resize-y rounded-lg border border-stone-200 bg-[#FAF8F5] px-3 py-3 text-sm font-normal leading-6 text-stone-800 outline-none transition placeholder:text-stone-400 focus:border-emerald-700 focus:bg-white focus:ring-2 focus:ring-emerald-700/15"
        />
        <span className="text-right text-xs font-normal text-stone-400">
          {comment.length}/1000 karakter
        </span>
      </label>

      {/* Error Message */}
      {error && (
        <p
          role="alert"
          className="m-0 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          {describeError(error)}
        </p>
      )}

      {/* Submit */}
      <button
        type="submit"
        disabled={submitting || !user}
        className="h-11 w-full rounded-lg bg-emerald-700 px-6 text-sm font-semibold text-white shadow-xs transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {!user
          ? "Login untuk Review"
          : submitting
            ? "Mengirim..."
            : "Kirim Review"}
      </button>
    </form>
  );
}
