import { useEffect } from "react";
import { Route, Routes } from "react-router-dom";
import AuthProvider from "./auth/AuthProvider";
import { useAuth } from "./auth/AuthContext";
import ScrollToTop from "./components/ScrollToTop";
import Navbar from "./components/Navbar";
import Footer from "./components/Footer";

import RequireAuth from "./components/RequireAuth";

import { useAsync } from "./hooks/useAsync";
import { getCartDetail } from "./api/aggregate";

import CartPage from "./pages/CartPage";
import LoginPage from "./pages/LoginPage";
import ProductDetailPage from "./pages/ProductDetailPage";
import ProductListPage from "./pages/ProductListPage";

// Komponen utama aplikasi
function AppContent() {
  const { user } = useAuth();

  // Mengambil ID user dari hasil autentikasi
  const userId = user?.id;

  // Mengambil isi keranjang berdasarkan user yang login
  const { data: cartData, reload: reloadCart } = useAsync(
    () => (userId ? getCartDetail(userId) : Promise.resolve(null)),
    [userId],
  );

  // Mendengarkan perubahan keranjang
  useEffect(() => {
    window.addEventListener("cart-updated", reloadCart);

    return () => {
      window.removeEventListener("cart-updated", reloadCart);
    };
  }, [reloadCart]);

  // Menghitung total kuantitas barang
  const cartCount =
    cartData?.items?.reduce(
      (total, item) => total + Number(item.quantity || 0),
      0,
    ) ?? 0;

  return (
    <>
      <ScrollToTop />

      <Navbar cartCount={cartCount} />

      <main className="w-full">
        <Routes>
          {/* Halaman produk */}
          <Route path="/" element={<ProductListPage />} />

          {/* Halaman detail produk */}
          <Route
            path="/products/:id"
            element={<ProductDetailPage userId={userId} />}
          />

          {/* Halaman login */}
          <Route path="/login" element={<LoginPage />} />

          {/* Halaman keranjang hanya untuk user yang login */}
          <Route
            path="/cart"
            element={
              <RequireAuth>
                <CartPage userId={userId} />
              </RequireAuth>
            }
          />

          {/* Halaman tidak ditemukan */}
          <Route path="*" element={<p>Halaman tidak ditemukan.</p>} />
        </Routes>
      </main>

      <Footer />
    </>
  );
}

// Root aplikasi
export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
