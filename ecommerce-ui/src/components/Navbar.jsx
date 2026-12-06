import { NavLink } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";

const linkClass = ({ isActive }) =>
  `text-[11px] font-semibold uppercase tracking-[0.2em] transition-colors duration-200 ${
    isActive
      ? "text-emerald-800 underline decoration-emerald-600 decoration-2 underline-offset-[10px]"
      : "text-stone-500 hover:text-emerald-800"
  }`;

export default function Navbar({ cartCount = 0 }) {
  const { user, logout } = useAuth();

  return (
    <header className="sticky top-0 z-30 border-b border-stone-200/80 bg-[#FAF8F5]/90 backdrop-blur-md">
      <div className="mx-auto grid h-16 w-full max-w-7xl grid-cols-[1fr_auto_1fr] items-center gap-4 px-4 sm:px-6 lg:px-8">
        {/* Navigasi kiri */}
        <nav className="flex items-center gap-5 sm:gap-8">
          <NavLink to="/" end className={linkClass}>
            Produk
          </NavLink>
        </nav>

        {/* Logo tengah */}
        <NavLink
          to="/"
          className="font-display text-2xl uppercase tracking-[0.12em] text-stone-900 sm:text-[28px]"
        >
          Hua
          <span className="font-bold text-emerald-800">HUA</span>
        </NavLink>

        {/* Bagian kanan */}
        <div className="flex items-center justify-end gap-3 sm:gap-4">
          {/* Informasi user dan tombol login/logout */}
          {user ? (
            <div className="flex items-center gap-2 sm:gap-3">
              <span className="hidden text-[11px] font-semibold uppercase tracking-wider text-stone-600 sm:inline">
                {user.name}
                {user.role === "admin" && " (admin)"}
              </span>

              <button
                type="button"
                onClick={logout}
                className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-stone-700 transition hover:border-rose-500 hover:bg-rose-50 hover:text-rose-700"
              >
                Keluar
              </button>
            </div>
          ) : (
            <NavLink
              to="/login"
              className="rounded-lg border border-emerald-700 bg-emerald-700 px-3 py-2 text-[10px] font-semibold uppercase tracking-wider text-white transition hover:bg-emerald-800"
            >
              Masuk
            </NavLink>
          )}

          {/* Icon keranjang */}
          <NavLink
            to="/cart"
            aria-label={`Keranjang Belanja, ${cartCount} barang`}
            className={({ isActive }) =>
              `relative grid h-9 w-9 place-items-center rounded-lg border transition-colors duration-200 ${
                isActive
                  ? "border-emerald-700 bg-emerald-700 text-white"
                  : "border-stone-300/90 bg-white text-stone-700 hover:border-emerald-700 hover:bg-emerald-50 hover:text-emerald-800"
              }`
            }
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
            >
              <circle cx="9" cy="21" r="1" />
              <circle cx="20" cy="21" r="1" />
              <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
            </svg>

            {cartCount > 0 && (
              <span className="absolute -right-2 -top-2 grid h-5 min-w-5 place-items-center rounded-full border-2 border-[#FAF8F5] bg-rose-600 px-1 text-[10px] font-bold leading-none text-white">
                {cartCount > 99 ? "99+" : cartCount}
              </span>
            )}
          </NavLink>
        </div>
      </div>
    </header>
  );
}
