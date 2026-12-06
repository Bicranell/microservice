import { useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { describeError } from "../utils/format";

export default function LoginPage() {
  const { user, notice, login } = useAuth();

  const navigate = useNavigate();
  const location = useLocation();

  const from = location.state?.from ?? "/";

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  if (user) return <Navigate to={from} replace />;

  async function handleSubmit(event) {
    event.preventDefault();

    setSubmitting(true);
    setError(null);

    try {
      await login(username, password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(err);
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-[85vh] items-center justify-center bg-[#F8F9F7] px-4 py-12 sm:px-6">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-2xl border border-stone-200/80 bg-white shadow-[0_20px_60px_-25px_rgba(0,0,0,0.12)] lg:grid-cols-[0.9fr_1.1fr]">
        {/* Branding */}
        <section className="relative flex min-h-[280px] flex-col justify-between overflow-hidden bg-[#064E3B] p-8 text-white sm:p-12 lg:min-h-[620px]">
          {/* Decorative elements */}
          <div className="pointer-events-none absolute -right-28 -top-28 h-80 w-80 rounded-full border border-white/10" />
          <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full border border-white/10" />
          <div className="pointer-events-none absolute -bottom-40 -left-32 h-96 w-96 rounded-full border border-white/10" />

          <div className="relative z-10">
            <div className="flex items-center gap-3">
              <div className="relative z-10">
                <p className="text-xs font-semibold uppercase tracking-[0.3em] text-emerald-300">
                  Welcome to
                </p>

                <h1 className="font-display mt-4 text-5xl font-bold uppercase tracking-[0.12em] sm:text-6xl">
                  Hua<span className="text-emerald-300">HUA</span>
                </h1>
              </div>
            </div>
          </div>

          <div className="relative z-10 mt-12 lg:mt-0">
            {/* <p className="mb-5 text-xs font-medium uppercase tracking-[0.3em] text-emerald-300">
              Your Shopping Destination
            </p> */}

            <h1 className="font-display text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
              Temukan produk
              <br />
              favoritmu.
            </h1>

            <p className="mt-6 max-w-sm text-sm leading-7 text-emerald-100/75">
              Pengalaman berbelanja yang lebih nyaman dengan pilihan produk
              berkualitas untuk menemani kebutuhan sehari-harimu.
            </p>
          </div>
          {/* 
          <div className="relative z-10 mt-12 flex items-center justify-between border-t border-white/15 pt-6">
            <span className="text-xs text-emerald-200/70">Since 2026</span>
          </div> */}
        </section>

        {/* Login Form */}
        <section className="flex flex-col justify-center px-7 py-12 sm:px-12 lg:px-16">
          <div className="mb-9">
            <h2 className="font-display text-3xl font-bold tracking-tight text-stone-900 sm:text-4xl">
              LOGIN
            </h2>
            {/* <p className="mt-3 text-sm leading-6 text-stone-500">
              Masuk ke akunmu untuk melanjutkan pengalaman berbelanja.
            </p> */}
          </div>
          {/* Notification */}
          {notice && (
            <div className="mb-6 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              {notice}
            </div>
          )}
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Username */}
            <div>
              <label
                htmlFor="username"
                className="mb-2 block text-sm font-medium text-stone-700"
              >
                Username
              </label>

              <input
                id="username"
                type="text"
                value={username}
                autoComplete="username"
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Masukkan username"
                required
                className="h-12 w-full rounded-lg border border-stone-200 bg-[#FAFAF9] px-4 text-sm text-stone-800 outline-none transition-all placeholder:text-stone-400 hover:border-stone-300 focus:border-emerald-700 focus:bg-white focus:ring-4 focus:ring-emerald-700/10"
              />
            </div>

            {/* Password */}
            <div>
              <label
                htmlFor="password"
                className="mb-2 block text-sm font-medium text-stone-700"
              >
                Password
              </label>

              <input
                id="password"
                type="password"
                value={password}
                autoComplete="current-password"
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan password"
                required
                className="h-12 w-full rounded-lg border border-stone-200 bg-[#FAFAF9] px-4 text-sm text-stone-800 outline-none transition-all placeholder:text-stone-400 hover:border-stone-300 focus:border-emerald-700 focus:bg-white focus:ring-4 focus:ring-emerald-700/10"
              />
            </div>

            {/* Error */}
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
              >
                {describeError(error)}
              </div>
            )}

            {/* Submit */}
            <button
              type="submit"
              disabled={submitting}
              className="mt-2 flex h-12 w-full items-center justify-center rounded-lg bg-[#065F46] px-6 text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#064E3B] hover:shadow-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-700/20 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? "Memeriksa..." : "Masuk ke Akun"}
            </button>
          </form>

          <p className="mt-9 text-center text-[11px] text-stone-400">
            © 2026 HuaHUA Store. All rights reserved.
          </p>
        </section>
      </div>
    </main>
  );
}
