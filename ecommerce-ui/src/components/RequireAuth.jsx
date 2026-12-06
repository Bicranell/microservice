// src/components/RequireAuth.jsx
// Penjaga halaman: yang belum login diarahkan ke halaman login.
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
export default function RequireAuth({ children }) {
  const { user, ready } = useAuth();
  const location = useLocation();
  if (!ready) return <p className="muted">Memuat...</p>;
  // state.from menyimpan halaman yang tadi dituju, supaya setelah login kita kembali ke sana.
  if (!user)
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return children;
}
